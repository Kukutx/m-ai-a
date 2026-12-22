/**
 * "How many are there?" on a site whose catalogue is a long table: the reader writes the table's total and its groups
 * where the table starts, so the answer does not depend on the few rows a search returns, and the rules make the
 * model give that total.
 */
import { describe, expect, it } from "vitest";
import { parse } from "node-html-parser";
import { extractPage, tableTotal, TOTAL_WORDS } from "../src/knowledge/html.js";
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
    expect(text).toContain("Totale: 7 voci (Nome, Categoria, Stato). Per categoria: Tributi (3), Autorizzazioni (2), Ambiente (1), Anagrafe (1). Per stato: Servizio attivo (7).");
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
    const item = (i: number, more = "") => `<tr><td><a href="/k/${i}">Voce ${i}</a>${more}</td></tr>`;
    const root = parse(`<table><tr><th>K</th></tr>${[1, 2, 3, 4].map((i) => item(i)).join("")}${item(5, inner)}</table>`);
    const outer = root.querySelector("table")!;
    expect(tableTotal(outer, "en")).toBe("Total: 5 items (K).");
    // The inner table has no column names: it lays out, it does not list.
    expect(tableTotal(outer.querySelectorAll("table")[0]!, "en")).toBeNull();
  });

  it("takes the head's row as the header, also with td cells, and counts no head or foot rows", () => {
    const body = Array.from({ length: 6 }, (_, i) => `<tr><td><a href="/s/${i}">Servizio ${i}</a></td><td>${i % 2 ? "Tributi" : "Anagrafe"}</td></tr>`).join("");
    const t = (html: string) => tableTotal(parse(html).querySelector("table")!, "it");
    expect(t(`<table><thead><tr><td>Nome</td><td>Categoria</td></tr></thead><tbody>${body}</tbody><tfoot><tr><td>Totale</td><td>6</td></tr></tfoot></table>`)).toBe(
      "Totale: 6 voci (Nome, Categoria). Per categoria: Anagrafe (3), Tributi (3).",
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

  it("states no total on one page of several, however the pager is written", () => {
    const at = (extra: string, url = "https://comune.example.it/servizi") => extractPage(catalogue("it").replace("</main>", `${extra}</main>`), url).text;
    // A later page in the address.
    expect(at("", "https://comune.example.it/servizi/pagina/2")).not.toContain("Totale:");
    expect(at("", "https://comune.example.it/servizi/2")).not.toContain("Totale:");
    // A blog's page navigation, a path pager, a portlet's pager, a labelled nav with "Pagina successiva".
    expect(at(`<div class="wp-pagenavi"><span aria-current="page">1</span><a href="https://comune.example.it/servizi/page/2/">2</a></div>`)).not.toContain("Totale:");
    expect(at(`<ul class="paginazione"><li><a href="/servizi/pagina/2">2</a></li></ul>`)).not.toContain("Totale:");
    expect(at(`<div class="lfr-pagination"><a href="/servizi?_portlet_INSTANCE_ab12_cur=2">2</a></div>`)).not.toContain("Totale:");
    expect(at(`<nav aria-label="Navigazione pagine"><a href="/servizi/2">Pagina successiva</a></nav>`)).not.toContain("Totale:");
    // Each sign alone: a pager's class, its label, a later page's path, a number in this list's query, a run of page
    // numbers, the number of the page shown, "Pagina 2", the page after, an arrow, "load more", "see all", "1 di 5".
    expect(at(`<ul class="lfr-pagination-buttons"><li><a href="javascript:;">Prima</a></li></ul>`)).not.toContain("Totale:");
    expect(at(`<nav aria-label="Paginazione"><button type="button">Vai</button></nav>`)).not.toContain("Totale:");
    expect(at(`<p><a href="/servizi/pagina/2">Altri servizi</a></p>`)).not.toContain("Totale:");
    expect(at(`<p><a href="/servizi?_portlet_INSTANCE_ab12_x=2">Altri</a></p>`)).not.toContain("Totale:");
    expect(at(`<ul><li><a href="#">1</a></li><li><a href="#">2</a></li></ul>`)).not.toContain("Totale:");
    expect(at(`<p><span aria-current="page">1</span></p>`)).not.toContain("Totale:");
    expect(at(`<p><a href="#">Pagina 2</a></p>`)).not.toContain("Totale:");
    expect(at(`<p><a href="/servizi/x">Successiva</a></p>`)).not.toContain("Totale:");
    expect(at(`<p><a href="/servizi/x">»</a></p>`)).not.toContain("Totale:");
    expect(at(`<p><button type="button">Carica altri risultati</button></p>`)).not.toContain("Totale:");
    expect(at(`<p><a href="/archivio-servizi">Vedi tutti</a></p>`)).not.toContain("Totale:");
    expect(at(`<p>Pagina 1 di 5</p>`)).not.toContain("Totale:");
    expect(at(`<p>Risultati 1-7 di 57</p>`)).not.toContain("Totale:");
    // Not a pager: a menu's current page, a carousel's dots and arrows, footnotes, a script's words.
    expect(at(`<nav><a href="/servizi" aria-current="page">Servizi</a></nav>`)).toContain("Totale: 7 voci");
    expect(at(`<div class="swiper"><div class="swiper-pagination"><a href="#s1">1</a><a href="#s2">2</a></div><button class="swiper-button-next" aria-label="Next slide">›</button></div>`)).toContain("Totale: 7 voci");
    expect(at(`<p>Nota<sup><a href="#n1">1</a></sup> e nota<sup><a href="#n2">2</a></sup></p>`)).toContain("Totale: 7 voci");
    expect(at(`<script>var t = "Pagina 1 di 5";</script>`)).toContain("Totale: 7 voci");
  });

  it("states a total only for a table that is clearly a list of items", () => {
    const names = ["Carta d'identità", "Passaporto", "Residenza", "Certificati", "IMU", "TARI"];
    const cats = ["Anagrafe", "Anagrafe", "Anagrafe", "Anagrafe", "Tributi", "Tributi"];
    const item = (i: number, more = "") => `<tr><td><a href="/servizi/s${i}">${names[i]}</a></td><td>${cats[i]}</td>${more}</tr>`;
    const items = (more = (_: number) => "") => names.map((_, i) => item(i, more(i))).join("");
    const t = (body: string, head = "<thead><tr><th>Nome</th><th>Categoria</th></tr></thead>", lang = "it") =>
      tableTotal(parse(`<table>${head}<tbody>${body}</tbody></table>`).querySelector("table")!, lang);
    expect(t(items())).toBe("Totale: 6 voci (Nome, Categoria). Per categoria: Anagrafe (4), Tributi (2).");
    // A total row in the body, a section row, a merged cell, a grouped head of two rows, a row of another shape.
    expect(t(`${items()}<tr><td><strong>Totale</strong></td><td>5</td></tr>`)).toBeNull();
    expect(t(`<tr><td colspan="2"><b>Tributi</b></td></tr>${items()}`)).toBeNull();
    expect(t(items().replace("<td>Anagrafe</td>", `<td rowspan="4">Anagrafe</td>`))).toBeNull();
    expect(t(items(), `<thead><tr><th colspan="2">Servizi</th></tr><tr><th>Nome</th><th>Categoria</th></tr></thead>`)).toBeNull();
    expect(t(items(), `<thead><tr><th>Servizi</th><th>Uffici</th></tr><tr><th>Nome</th><th>Categoria</th></tr></thead>`)).toBeNull();
    expect(t(`${items()}<tr><td><a href="/servizi/altro">Altro</a></td></tr>`)).toBeNull();
    // An empty spacer row is no item.
    expect(t(items().replace("</tr><tr>", "</tr><tr><td></td><td></td></tr><tr>"))).toBe("Totale: 6 voci (Nome, Categoria). Per categoria: Anagrafe (4), Tributi (2).");
    // Amounts, dates and times are no groups.
    const fee = (i: number) => `<td>€ ${i < 3 ? "16,00" : "1.234,56"}</td><td>${i < 3 ? "01/02/2026" : "9:00-12:00"}</td>`;
    expect(t(items(fee), "<thead><tr><th>Nome</th><th>Categoria</th><th>Importo</th><th>Scadenza</th></tr></thead>")).toBe(
      "Totale: 6 voci (Nome, Categoria, Importo, Scadenza). Per categoria: Anagrafe (4), Tributi (2).",
    );
    // A column with any amount is no group: its groups would not add up to the total.
    const mixed = (i: number) => `<td>${i < 4 ? "€ 16,00" : "Gratuito"}</td><td>${i < 4 ? "Gratuito" : "€ 16,00"}</td>`;
    expect(t(items(mixed), "<thead><tr><th>Nome</th><th>Categoria</th><th>Importo</th><th>Costo</th></tr></thead>")).toBe(
      "Totale: 6 voci (Nome, Categoria, Importo, Costo). Per categoria: Anagrafe (4), Tributi (2).",
    );
    // A group's name may hold a digit ("Area 2"): it is a group, and the groups add up to the total.
    const areas = ["Area 2", "Area 2", "Anagrafe", "Anagrafe", "Tributi", "Tributi"];
    expect(t(items((i) => `<td>${areas[i]}</td>`), "<thead><tr><th>Nome</th><th>Categoria</th><th>Settore</th></tr></thead>")).toBe(
      "Totale: 6 voci (Nome, Categoria, Settore). Per categoria: Anagrafe (4), Tributi (2). Per settore: Anagrafe (2), Area 2 (2), Tributi (2).",
    );
    // A column often empty (two of six) is no group: its groups would not add up to the total.
    const places = ["Nord", "Nord", "Est", "Est", "", ""];
    expect(t(items((i) => `<td>${places[i]}</td>`), "<thead><tr><th>Nome</th><th>Categoria</th><th>Sede</th></tr></thead>")).toBe(
      "Totale: 6 voci (Nome, Categoria, Sede). Per categoria: Anagrafe (4), Tributi (2).",
    );
    // Opening hours, as rows (each day linked to its booking page) or as columns.
    const days = ["Lunedì", "Martedì", "Mercoledì", "Giovedì", "Venerdì"];
    const hours = days.map((d, i) => `<tr><td><a href="/prenota/${i}">${d}</a></td><td>Mattina</td><td>Ufficio aperto</td></tr>`).join("");
    expect(t(hours, "<thead><tr><th>Giorno</th><th>Mattina</th><th>Pomeriggio</th></tr></thead>")).toBeNull();
    expect(t(items(() => "<td>9-12</td><td>Chiuso</td>"), "<thead><tr><th>Ufficio</th><th>Lunedì</th><th>Martedì</th><th>Mercoledì</th></tr></thead>")).toBeNull();
    // No links to their own pages: a table of names and numbers, not a catalogue; two rows to one page are no list either.
    expect(t(items().replace(/<a href="[^"]*">|<\/a>/g, ""))).toBeNull();
    expect(t(items().replace("/servizi/s1", "/servizi/s0"))).toBeNull();
    // A page's worth of rows may be the first page of a longer list.
    const many = (n: number) => Array.from({ length: n }, (_, i) => `<tr><td><a href="/servizi/v${i}">Voce</a></td><td>${i % 2 ? "Tributi" : "Anagrafe"}</td></tr>`).join("");
    expect(t(many(10))).toBeNull();
    expect(t(many(11))).toMatch(/^Totale: 11 voci/);
  });

  it("counts no row that is not an item: a section's heading, an item to come", () => {
    const names = ["Carta d'identità", "Passaporto", "Residenza", "Certificati", "IMU", "TARI"];
    const cats = ["Anagrafe", "Anagrafe", "Anagrafe", "Anagrafe", "Tributi", "Tributi"];
    const items = names.map((n, i) => `<tr><td><a href="/servizi/s${i}">${n}</a></td><td>${cats[i]}</td></tr>`);
    const t = (extra: string) =>
      tableTotal(parse(`<table><thead><tr><th>Nome</th><th>Categoria</th></tr></thead><tbody>${[...items.slice(0, 3), extra, ...items.slice(3)].join("\n")}</tbody></table>`).querySelector("table")!, "it");
    expect(t("")).toBe("Totale: 6 voci (Nome, Categoria). Per categoria: Anagrafe (4), Tributi (2).");
    expect(t("<tr><th>Altri servizi</th><td></td></tr>")).toBeNull();
    expect(t("<tr><td><strong>Altri servizi</strong></td><td></td></tr>")).toBeNull();
    expect(t(`<tr><td><a href="/servizi/altri">Altri servizi</a></td><td></td></tr>`)).toBeNull();
    expect(t("<tr><td>Altri servizi in arrivo</td><td>-</td></tr>")).toBeNull();
    // Each rule alone: a row headed by a header cell, a row with no page of its own, a total row, a row of more cells.
    expect(t(`<tr><th><a href="/servizi/sezione">Altri servizi</a></th><td>Varie</td></tr>`)).toBeNull();
    expect(t("<tr><td>Altri servizi in arrivo</td><td>Varie</td></tr>")).toBeNull();
    expect(t(`<tr><td><a href="/servizi/riepilogo">Totale</a></td><td>Riepilogo</td></tr>`)).toBeNull();
    expect(t(`<tr><td><a href="/servizi/altro">Altro</a></td><td>Varie</td><td>Nota</td></tr>`)).toBeNull();
    expect(t("<tr><td>Servizio in arrivo</td><td>Tributi</td></tr>")).toBeNull();
    expect(t("<tr><th>Altri servizi</th><td>Tributi</td></tr>")).toBeNull();
    expect(t(`<tr><td><a href="/servizi/nuovo">Servizio in arrivo</a></td><td>n.d.</td></tr>`)).toBeNull();
  });

  it("states no total for a table the page says is a part of a longer list", () => {
    const rows = Array.from({ length: 11 }, (_, i) => `<tr><td><a href="/servizi/s${i}">Servizio ${i}</a></td><td>${i % 2 ? "Tributi" : "Stato civile"}</td></tr>`).join("");
    const table = `<table><thead><tr><th>Nome</th><th>Categoria</th></tr></thead><tbody>${rows}</tbody></table>`;
    // Minified: no space between the elements.
    const page = (extra: string, url = "https://comune.example.it/servizi") => extractPage(`<html lang="it"><body><main><h1>Servizi</h1>${table}${extra}</main></body></html>`, url).text;
    expect(page("")).toContain("Totale: 11 voci");
    for (const extra of [
      "<p>Pagina 1 di 5</p>",
      "<p>Page 1 of 5</p>",
      "<p>Mostrati 11 di 57 risultati</p>",
      "<p>Elementi visualizzati: 11 di 57</p>",
      "<p>Visualizzati 11 servizi su 57</p>",
      "<p>Showing 11 of 57 results</p>",
      "<p>11 of 57 results</p>",
      "<p>57 servizi trovati</p>",
      "<p>Risultati: 57</p>",
      "<p>Elementi per pagina: 10</p>",
      `<div><span>1</span> <a href="/servizi/2">2</a></div>`,
      `<ul class="pagination"><li class="active">1</li><li data-page="2">2</li></ul>`,
      `<p><a href="/servizi/elenco?page=2">Pagina seguente »</a></p>`,
      `<p><a href="/servizi/elenco">Indietro</a></p>`,
      `<p><a href="/servizi/elenco">Ultima</a></p>`,
      `<p><a href="/servizi/elenco">Last</a></p>`,
      `<select name="vai"><option>1</option><option>2</option><option>3</option></select>`,
      // A single page number, wherever it leads; in the table's foot too.
      `<div><span>1</span> <a href="/servizi/elenco?page=2">2</a></div>`,
      `<div class="nav-links"><span>1</span> <a href="/servizi/page-2">2</a></div>`,
      `<ul><li>1</li><li><a href="/servizi/elenco/2">2</a></li></ul>`,
      // The page states its count otherwise.
      "<p>Trovati 57 servizi</p>",
      "<p>Sono presenti 57 servizi</p>",
      "<p>57 elementi</p>",
      "<p>Totale: 57</p>",
      "<h2>Servizi (57)</h2>",
      "<p>Showing 57</p>",
    ]) expect(page(extra), extra).not.toContain("Totale: 11 voci");
    expect(extractPage(`<html lang="it"><body><main>${table.replace("</table>", `<tfoot><tr><td colspan="2"><strong>1</strong> <a href="/servizi/2">2</a></td></tr></tfoot></table>`)}</main></body></html>`, "https://comune.example.it/servizi").text).not.toContain("Totale:");
    // The table's own count, or an amount, is no other count.
    for (const same of ["<p>Trovati 11 servizi</p>", "<h2>Servizi (11)</h2>", "<p>Totale: 16,00 €</p>", "<p>Totale 16 euro</p>"]) expect(page(same), same).toContain("Totale: 11 voci");
    // A row's own page whose link is a bare number, in the table's body, is no pager.
    const numbered = table.replace(/<a href="\/servizi\/s(\d+)">Servizio \d+<\/a>/g, `<a href="/atti/$1">$1</a>`);
    expect(extractPage(`<html lang="it"><body><main>${numbered}</main></body></html>`, "https://comune.example.it/servizi").text).toContain("Totale: 11 voci");
    // The page states the table's own count, or a count of something else's parts that is not one: the total stays.
    expect(page("<p>11 servizi trovati</p>")).toContain("Totale: 11 voci");
    expect(page("<p>Legge 39/2015, de 1 de octubre</p>")).toContain("Totale: 11 voci");
    expect(page("<p>Real Decreto 203 de 2 de marzo</p>")).toContain("Totale: 11 voci");
    // A row's own page in the table ("/servizi/2") is no pager.
    expect(extractPage(`<html lang="it"><body><main>${table.replace("/servizi/s2", "/servizi/2")}</main></body></html>`, "https://comune.example.it/servizi").text).toContain("Totale: 11 voci");
  });

  it("states no total for one list split into several tables", () => {
    const part = (from: number, to: number) =>
      `<table><thead><tr><th>Nome</th><th>Categoria</th></tr></thead><tbody>${Array.from({ length: to - from }, (_, i) => `<tr><td><a href="/servizi/s${from + i}">Servizio ${from + i}</a></td><td>${i % 2 ? "Tributi" : "Anagrafe"}</td></tr>`).join("")}</tbody></table>`;
    const page = (body: string) => extractPage(`<html lang="it"><body><main><h1>Servizi</h1>${body}</main></body></html>`, "https://comune.example.it/servizi").text;
    expect(page(`<h2>A-L</h2>${part(0, 11)}`)).toContain("Totale: 11 voci");
    expect(page(`<h2>A-L</h2>${part(0, 11)}<h2>M-Z</h2>${part(11, 18)}`)).not.toContain("Totale:");
    // A part that has no total of its own (a page's worth of rows, too few rows, a row without a link, no header) is still
    // a part: the other part's count is not the list's.
    expect(page(`<h2>A-L</h2>${part(0, 10)}<h2>M-Z</h2>${part(10, 18)}`)).not.toContain("Totale:");
    expect(page(`<h2>A-L</h2>${part(0, 11)}<h2>M-Z</h2>${part(11, 15)}`)).not.toContain("Totale:");
    expect(page(`<h2>A-L</h2>${part(0, 11)}<h2>M-Z</h2>${part(11, 17).replace(/<a href="\/servizi\/s12">(Servizio 12)<\/a>/, "$1")}`)).not.toContain("Totale:");
    expect(page(`${part(0, 11)}${part(11, 17).replace(/<thead>.*?<\/thead>/, "")}`)).not.toContain("Totale:");
    // A second table that is no list (a small one) leaves the first one's total.
    expect(page(`${part(0, 11)}<table><tr><th>Orari</th></tr><tr><td>9-12</td></tr></table>`)).toContain("Totale: 11 voci");
  });

  it("writes the total line in the 13 languages, without a case a column name cannot take", () => {
    const names = ["Alfa", "Beta", "Gamma", "Delta", "Epsilon", "Zeta"];
    const body = names.map((n, i) => `<tr><td><a href="/s/${i}">${n}</a></td><td>${i % 2 ? "B" : "A"}</td></tr>`).join("");
    const t = (lang: string) => tableTotal(parse(`<table><tr><th>Name</th><th>Kategorie</th></tr>${body}</table>`).querySelector("table")!, lang);
    expect(t("de")).toBe("Gesamt: 6 Einträge (Name, Kategorie). Kategorie: A (3), B (3).");
    expect(t("ro")).toBe("Număr de elemente: 6 (Name, Kategorie). După kategorie: A (3), B (3).");
    expect(t("sl")).toMatch(/^Število postavk: 6 \(Name, Kategorie\)\. Kategorie: A \(3\)/);
    expect(t("sq")).toMatch(/^Numri i zërave: 6 \(/);
    expect(t("uk")).toMatch(/^Кількість позицій: 6 \(/);
    expect(t("ar")).toMatch(/^عدد العناصر: 6 \(/);
  });

  it("writes no space before a counter word of one character", () => {
    expect(extractPage(catalogue("zh"), "https://example.cn/a").text).toContain("合计: 7项 (Nome, Categoria, Stato).");
  });
});

describe("a total only when nothing on the page can make it wrong", () => {
  // A list of services in tables of Nome | Categoria, every row linked, at a listing's own address.
  const cats3 = (i: number) => ["Tributi", "Anagrafe", "Ambiente"][i % 3]!;
  const row = (i: number, cat: string) => `<tr><td><a href="/servizi/x/s${i}">Servizio ${i}</a></td><td>${cat}</td></tr>`;
  const table = (from: number, n: number, cat = cats3, head = "<th>Nome</th><th>Categoria</th>") =>
    `<table><thead><tr>${head}</tr></thead><tbody>${Array.from({ length: n }, (_, k) => row(from + k, cat(from + k))).join("")}</tbody></table>`;
  const page = (body: string, lang = "it") => `<!doctype html><html lang="${lang}"><head><title>Servizi</title></head><body><main><h1>Elenco servizi</h1>${body}</main></body></html>`;
  const T11 = table(1, 11);
  // The total line in any language ("Totale: 11", "Număr de elemente: 11").
  const LINE = new RegExp(`^(?:${Object.values(TOTAL_WORDS).map((w) => w.total).join("|")}): \\d+`, "mu");
  const total = (html: string) => LINE.exec(extractPage(html, "https://comune.example.it/servizi").text)?.[0] ?? null;

  it("states none under year tabs, year archives, year filters or a layout table's pager", () => {
    const cases: Record<string, string> = {
      yearTabs: page(`<div role="tablist"><button role="tab">2025</button><button role="tab">2024</button></div><div role="tabpanel">${T11}</div><div role="tabpanel" hidden>${table(12, 3)}</div>`),
      yearTabLinks: page(`<ul role="tablist"><li><a role="tab" href="#y25">2025</a></li><li><a role="tab" href="#y24">2024</a></li></ul><div role="tabpanel" id="y25">${T11}</div><div role="tabpanel" id="y24" hidden>${table(12, 9)}</div>`),
      yearLinks: page(`${T11}<p>Archivio: <a href="/servizi/archivio/2024">2024</a> <a href="/servizi/archivio/2023">2023</a></p>`),
      yearButtons: page(`<div><button data-anno="2025">2025</button><button data-anno="2024">2024</button></div>${T11}`),
      oneYear: page(`<p><a href="/servizi/archivio/2024">2024</a></p>${T11}`),
      layoutPager: page(`<table><tr><td>${T11}<p><a href="/servizi/lista.php?pag=2">2</a> <a href="/servizi/lista.php?pag=3">3</a></p></td></tr></table>`),
    };
    for (const [name, html] of Object.entries(cases)) expect(total(html), name).toBeNull();
  });

  it("states none when another part of the list is in a hidden panel, or has other columns", () => {
    const cases: Record<string, string> = {
      hiddenTab: page(`<div role="tablist"><button role="tab">A-L</button><button role="tab">M-Z</button></div><div role="tabpanel">${T11}</div><div role="tabpanel" hidden>${table(12, 8)}</div>`),
      ariaHiddenPane: page(`<ul class="nav nav-tabs"><li><a href="#al">A-L</a></li><li><a href="#mz">M-Z</a></li></ul><div class="tab-content"><div class="tab-pane active" id="al">${T11}</div><div class="tab-pane" id="mz" aria-hidden="true">${table(12, 8)}</div></div>`),
      hiddenAccordion: page(`<button aria-expanded="true">A-L</button><div>${T11}</div><button aria-expanded="false">M-Z</button><div hidden>${table(12, 8)}</div>`),
      otherColumnsTab: page(`<div class="tab-pane active">${T11}</div><div class="tab-pane">${table(12, 4, cats3, "<th>Nome</th><th>Ufficio</th>")}</div>`),
      extraColumn: page(`<h2>2025</h2>${T11}<h2>2024</h2>${table(12, 10, cats3, "<th>Nome</th><th>Categoria</th>").replace(/<\/th><\/tr>/, "</th><th>Esito</th></tr>").replace(/<\/td><\/tr>/g, "</td><td>Chiuso</td></tr>")}`),
      lettersInHead: page(`${table(1, 11, cats3, "<th>Servizi A-L</th><th>Categoria</th>")}${table(12, 10, cats3, "<th>Servizi M-Z</th><th>Categoria</th>")}`),
      accordionOtherColumns: page(`<div class="accordion"><div class="accordion-item"><h2 class="accordion-header"><button class="accordion-button">Tributi</button></h2><div class="accordion-collapse collapse show"><div class="accordion-body">${table(1, 11, () => "Tributi", "<th>Servizio</th><th>Area</th>")}</div></div></div><div class="accordion-item"><h2 class="accordion-header"><button class="accordion-button collapsed">Anagrafe</button></h2><div class="accordion-collapse collapse"><div class="accordion-body">${table(12, 4, () => "Anagrafe", "<th>Servizio</th><th>Sportello</th>")}</div></div></div></div>`),
    };
    for (const [name, html] of Object.entries(cases)) expect(total(html), name).toBeNull();
  });

  it("states none when a table that lists things holds the list or is held in it", () => {
    const outer = (inner: string) => `<table><thead><tr><th>Area</th></tr></thead><tbody><tr><td><a href="/aree/tributi">Tributi</a>${inner}</td></tr><tr><td><a href="/aree/anagrafe">Anagrafe</a></td></tr></tbody></table>`;
    expect(total(page(outer(T11)))).toBeNull();
    expect(total(page(T11.replace("<td>Tributi</td>", `<td>${outer("")}</td>`)))).toBeNull();
  });

  it("states none beside a control that shows more, whatever element it is", () => {
    for (const more of [
      `<button type="button">Carica più servizi</button>`,
      `<a class="btn btn-primary" role="button">Carica altri</a>`,
      `<div class="btn" role="button" tabindex="0">Carica altri</div>`,
      `<button>Altri servizi</button>`,
      `<span class="btn" onclick="more()">Mostra altri</span>`,
      `<p><a>Carica altri</a></p>`,
    ]) expect(total(page(`${T11}${more}`)), more).toBeNull();
  });

  it("states none when the page states another count", () => {
    for (const [said, lang] of [
      [`<p>Totale servizi: 57</p>`, "it"],
      [`<p>Numero di servizi: 57</p>`, "it"],
      [`<p>Ci sono 57 pratiche</p>`, "it"],
      [`<p>Elenco dei 57 procedimenti</p>`, "it"],
      [`<h2><a href="/servizi">Servizi (57)</a></h2>`, "it"],
      [`<h2>Servizi <span class="badge">57</span></h2>`, "it"],
      [`<h2>Servizi <small>(<span>57</span>)</small></h2>`, "it"],
      [`<h2>Servizi (57)<div class="sub">Tutti gli sportelli</div></h2>`, "it"],
      [`<div role="tablist"><button role="tab">Attivi (11)</button><button role="tab">Archiviati (46)</button></div>`, "it"],
      [`<p>57 services</p>`, "en"],
      [`<p>There are 57 forms</p>`, "en"],
      [`<p>Es gibt 57 Formulare</p>`, "de"],
      [`<p>Il y a 57 démarches</p>`, "fr"],
      [`<p>Hay 57 trámites</p>`, "es"],
      [`<p>Se encontraron 57 trámites</p>`, "es"],
      [`<p>Existem 57 formulários</p>`, "pt"],
      [`<p>Há 57 formulários</p>`, "pt"],
      [`<p>Există 57 formulare</p>`, "ro"],
      [`<p>合计：57</p>`, "zh"],
      [`<p>共57项</p>`, "zh"],
    ] as const) expect(total(page(`${said}${T11}`, lang)), said).toBeNull();
  });

  it("states none for a pager in the table's foot, by its number alone or by its address alone", () => {
    expect(total(page(T11.replace("</table>", `<tfoot><tr><td colspan="2"><strong>1</strong> <a href="/servizi/elenco?page=2">2</a></td></tr></tfoot></table>`)))).toBeNull();
    expect(total(page(T11.replace("</table>", `<tfoot><tr><td colspan="2"><a href="/servizi/2"><img src="/next.svg" alt=""></a></td></tr></tfoot></table>`)))).toBeNull();
  });

  it("states none beside another part that is no list-like table by the old measure, or a pager of plain numbers", () => {
    const cases: Record<string, string> = {
      // Two linked rows make a list, with a header or not, whatever the columns.
      fewLinks: page(`${T11}${table(12, 6, cats3, "<th>Titolo</th><th>Esito</th>").replace(/<a href="\/servizi\/x\/s(1[3-6])">(Servizio \d+)<\/a>/g, "$2")}`),
      noHead3Columns: page(`${T11}<table><tbody>${Array.from({ length: 6 }, (_, k) => `<tr><td><a href="/servizi/x/m${k}">Servizio M${k}</a></td><td>Tributi</td><td>Nota</td></tr>`).join("")}</tbody></table>`),
      // A header and one linked row of two.
      halfLinked: page(`${T11}<table><thead><tr><th>Documento</th><th>Formato</th><th>Data</th></tr></thead><tbody><tr><td><a href="/doc/1.pdf">Modulo 1</a></td><td>PDF</td><td>-</td></tr><tr><td>Modulo 2</td><td>-</td><td>-</td></tr></tbody></table>`),
      ulPart: page(`<h2>A-L</h2>${T11}<h2>M-Z</h2><ul>${Array.from({ length: 6 }, (_, k) => `<li><a href="/servizi/x/m${k}">Servizio M${k}</a></li>`).join("")}</ul>`),
      hiddenUlPart: page(`<div class="tab-content"><div class="tab-pane active">${T11}</div><div class="tab-pane" hidden><ul><li><a href="/servizi/x/m1">Servizio M1</a></li><li><a href="/servizi/x/m2">Servizio M2</a></li></ul></div></div>`),
      templatePart: page(`${T11}<template>${table(12, 8)}</template>`),
      spanPager: page(`${T11}<div class="pages"><span data-p="1">1</span><span data-p="2">2</span></div>`),
      textPager: page(`${T11}<p>1 2 3 … 9</p>`),
      liSpanPager: page(`${T11}<ul class="js-pages"><li><span>1</span></li><li><span>2</span></li></ul>`),
    };
    for (const [name, html] of Object.entries(cases)) expect(total(html), name).toBeNull();
  });

  it("states none on a filtered page, under tabs that link to other pages, or beside the rest of the list anywhere", () => {
    const ml = (n: number, from = "/servizi/x/m") => Array.from({ length: n }, (_, k) => `<li><a href="${from}${k}">Servizio M${k}</a></li>`).join("");
    const cases: Record<string, string> = {
      // A filter with a value chosen at the listing's own address.
      yearChosen: page(`<form action="/bandi"><label>Anno <select name="anno"><option value="">Tutti</option><option selected>2025</option><option>2024</option></select></label><button type="submit">Filtra</button></form>${T11}`),
      statusChosen: page(`<form action="/bandi"><select name="stato"><option value="">Tutti</option><option selected>In corso</option><option>Scaduti</option></select><button type="submit">Cerca</button></form>${T11}`),
      boxChecked: page(`<form><label><input type="checkbox" name="cat" value="tributi" checked> Tributi</label><label><input type="checkbox" name="cat" value="casa"> Casa</label></form>${T11}`),
      wordsSearched: page(`<form role="search"><input type="search" name="q" value="carta"><button>Cerca</button></form>${T11}`),
      // Tabs as links to other pages, the current one marked, in another container than the table.
      statusTabs: page(`<div class="container"><ul class="nav nav-tabs"><li class="nav-item"><a class="nav-link active" href="/servizi">In corso</a></li><li class="nav-item"><a class="nav-link" href="/servizi/scaduti">Scaduti</a></li></ul></div><div class="container"><h2>Bandi in corso</h2>${T11}</div>`),
      statusTabsAria: page(`<div><ul><li><a aria-current="page" href="/servizi/">In corso</a></li><li><a href="/servizi/scaduti">Scaduti</a></li></ul></div><section><h2>In corso</h2>${T11}</section>`),
      // The rest of the list as links under the rows' folder, in an aside, a menu of the content or another section.
      restInAside: page(`<article><h2>A-L</h2>${T11}</article><aside><h2>M-Z</h2><ul>${ml(6)}</ul></aside>`),
      restInNav: page(`<h2>A-L</h2>${T11}<nav aria-label="Servizi M-Z"><ul>${ml(6)}</ul></nav>`),
      restInSection: page(`<section><h2>A-L</h2>${T11}</section><section><h2>M-Z</h2><ul>${ml(6)}</ul></section>`),
      // A page-wide form around the content (one form for the whole page) is no part of the page left out.
      pageForm: `<!doctype html><html lang="it"><body><form id="aspnetForm" method="post" action="./servizi"><main><h1>Servizi</h1><h2>A-L</h2>${T11}<h2>M-Z</h2><ul>${ml(6, "/schede/m")}</ul></main></form></body></html>`,
    };
    for (const [name, html] of Object.entries(cases)) expect(total(html), name).toBeNull();
  });

  it("keeps it beside a filter left on everything, a page-wide form, and links elsewhere", () => {
    expect(total(page(`<form action="/bandi"><select name="anno"><option value="" selected>Tutti</option><option>2025</option><option>2024</option></select><button type="submit">Filtra</button></form>${T11}`))).toBe("Totale: 11");
    expect(total(page(`<form><label><input type="radio" name="stato" value="" checked> Tutti</label><label><input type="radio" name="stato" value="aperti"> Aperti</label></form><form role="search"><input type="search" name="q" value=""></form>${T11}`))).toBe("Totale: 11");
    expect(total(`<!doctype html><html lang="it"><body><form id="aspnetForm" method="post" action="./servizi"><main><h1>Servizi</h1>${T11}</main></form></body></html>`)).toBe("Totale: 11");
    expect(total(page(`<div class="row"><aside class="col-lg-3"><ul class="link-list"><li><a href="/link/1">Link 1</a></li><li><a href="/link/2">Link 2</a></li><li><a href="/link/3">Link 3</a></li></ul></aside><div class="col-lg-9"><h2>Uffici</h2>${T11}</div></div>`))).toBe("Totale: 11");
    expect(total(page(`<table><thead><tr><th>Ufficio</th><th>Telefono</th><th>Email</th></tr></thead><tbody>${Array.from({ length: 14 }, (_, k) => `<tr><td><a href="/uffici/u${k}">Ufficio ${k}</a></td><td>06 55${k}</td><td><a href="mailto:u${k}@comune.example.it">Scrivi</a></td></tr>`).join("")}</tbody></table>`))).toBe("Totale: 14");
    // A breadcrumb marks this page current beside a link elsewhere: no tabs.
    expect(total(page(`<nav aria-label="breadcrumb"><ol class="breadcrumb"><li class="breadcrumb-item"><a href="/">Home</a></li><li class="breadcrumb-item active"><a href="/servizi" aria-current="page">Servizi</a></li></ol></nav>${T11}`))).toBe("Totale: 11");
    expect(total(page(`<div class="cmp-breadcrumbs"><ol><li><a href="/">Home</a></li><li class="active"><a href="/servizi">Servizi</a></li></ol></div>${T11}`))).toBe("Totale: 11");
    expect(total(page(`<p>Sono presenti 11 servizi</p>${T11}`))).toBe("Totale: 11");
    // An order left on its first choice, «all» chosen further down, a language in the page's head.
    expect(total(page(`<form><select name="ordine"><option value="data" selected>Data</option><option value="titolo">Titolo</option></select></form>${T11}`))).toBe("Totale: 11");
    expect(total(page(`<form><select name="anno"><option value="2026">2026</option><option value="all" selected>Tutti gli anni</option></select></form>${T11}`))).toBe("Totale: 11");
    expect(total(page(`<header><select name="lingua"><option>English</option><option selected>Italiano</option></select></header>${T11}`))).toBe("Totale: 11");
    // A link to this page not marked current; one link under the rows' folder; rows at the site's root.
    expect(total(page(`<div><ul><li><a href="/servizi">Tutti i servizi</a></li><li><a href="/notizie">Notizie</a></li></ul></div><section><h2>Elenco</h2>${T11}</section>`))).toBe("Totale: 11");
    expect(total(page(`<section><h2>Servizi</h2>${T11}</section><section><ul><li><a href="/servizi/x/s1">In evidenza: Servizio 1</a></li><li><a href="/notizie/1">Notizia 1</a></li></ul></section>`))).toBe("Totale: 11");
    expect(total(page(`<section><h2>Servizi</h2>${T11.replace(/\/servizi\/x\//g, "/")}</section><section><h2>Notizie</h2><ul><li><a href="/notizia-1">Notizia 1</a></li><li><a href="/notizia-2">Notizia 2</a></li></ul></section>`))).toBe("Totale: 11");
  });

  it("reads a heading's count however long its words", () => {
    expect(total(page(`<h2>${"Servizi comunali per cittadini e imprese ".repeat(8)}(57)</h2>${T11}`))).toBeNull();
    expect(total(page(`<h2>${"<span>Servizi</span> ".repeat(60)}(57)</h2>${T11}`))).toBeNull();
  });

  it("keeps it beside what is no part of the list", () => {
    // Italian "ha" is no Portuguese "há"; a row's own numbers are no pager; a small table in each row is the row's.
    expect(total(page(`<p>Il comune ha 5 frazioni e ha 30 giorni per rispondere</p>${T11}`))).toBe("Totale: 11");
    expect(total(page(table(1, 11, cats3, "<th>Atto</th><th>Anno</th>").replace(/<td>(Tributi|Anagrafe|Ambiente)<\/td>/g, '<td><a href="/anni/2024">2024</a></td>').replace(/>Servizio (\d+)</g, ">$1<")))).toBe("Totale: 11");
    expect(total(page(T11.replace(/<td>(Tributi|Anagrafe|Ambiente)<\/td>/g, "<td>$1<table><tr><td>Tel</td><td>06 1</td></tr></table></td>")))).toBe("Totale: 11");
    // A layout table around it, one linked box of one column, menus, the page's foot, cards that are no list.
    expect(total(page(`<table><tr><td>${T11}</td></tr></table>`))).toBe("Totale: 11");
    expect(total(page(`${T11}<table><tr><td><a href="/contatti">Contatti dell'ufficio</a></td></tr></table>`))).toBe("Totale: 11");
    expect(total(page(`<nav aria-label="breadcrumb"><ol><li><a href="/">Home</a></li><li><a href="/servizi">Servizi</a></li></ol></nav>${T11}<footer><ul><li><a href="/privacy">Privacy</a></li><li><a href="/note-legali">Note legali</a></li></ul></footer>`))).toBe("Totale: 11");
    expect(total(page(`<div class="card-wrapper">${Array.from({ length: 3 }, (_, k) => `<div class="card"><a href="/servizi/x/s${k + 1}">Servizio ${k + 1}</a></div>`).join("")}</div>${T11}`))).toBe("Totale: 11");
    expect(total(page(`${T11}<p>Piano <span>1</span>, stanza <span>2</span></p>`))).toBe("Totale: 11");
    // A list of links in another section, a single link in a list, numbers that do not follow one another.
    expect(total(page(`<section><h2>Servizi</h2>${T11}</section><section><h2>Notizie</h2><ul><li><a href="/notizie/1">Notizia 1</a></li><li><a href="/notizie/2">Notizia 2</a></li></ul></section>`))).toBe("Totale: 11");
    expect(total(page(`${T11}<ul><li><a href="/servizi-archivio">Archivio</a></li></ul>`))).toBe("Totale: 11");
    expect(total(page(`${T11}<p><span>06</span> <span>55</span></p>`))).toBe("Totale: 11");
  });

  it("still states it when nothing on the page can make it wrong", () => {
    expect(total(page(T11))).toBe("Totale: 11");
    for (const [lang, line] of [["en", "Total: 11"], ["de", "Gesamt: 11"], ["ro", "Număr de elemente: 11"], ["zh", "合计: 11"]]) expect(total(page(T11, lang)), lang).toBe(line);
    expect(total(page(`<p>11 risultati</p>${T11}`))).toBe("Totale: 11");
    expect(total(page(table(1, 11, (i) => (i <= 4 ? "Area 2" : i <= 8 ? "Tributi" : "Anagrafe"))))).toBe("Totale: 11");
    expect(total(page(T11.replace("</table>", `<tfoot><tr><td>Totale</td><td>1.234,00 €</td></tr></tfoot></table>`)))).toBe("Totale: 11");
    for (const amount of ["<p>Totale: 16,00 €</p>", "<p>Totale 120 €</p>", "<p>Totale € 57</p>"]) expect(total(page(`${T11}${amount}`)), amount).toBe("Totale: 11");
    expect(total(page(`<h2>Servizi (57)</h2>${table(1, 57)}`))).toBe("Totale: 57");
    expect(total(page(`<h2>Bandi 2026</h2>${T11}`))).toBe("Totale: 11");
    // A link to other services is no part of this list; a button of that name shows more of it.
    expect(total(page(`${T11}<footer><a href="/altri-servizi">Altri servizi</a></footer>`))).toBe("Totale: 11");
    expect(total(page(`<p>Servizi24 attivi, Area 2, COVID-19, Legge 241/90</p>${T11}`))).toBe("Totale: 11");
  });
});

describe("the count rule", () => {
  it("gives a count from the total a source states", () => {
    const system = buildSystemPrompt({ assistantName: "A", instructions: "", groundedOnly: true, tools: { search: true, handoff: false, actions: false } });
    expect(system).toContain("give the total a source states");
    expect(system).toContain("never say that there is no total when a source states one");
  });
});
