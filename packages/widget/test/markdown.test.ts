// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { begun, citationNumbers, collapseCitations, plainText, renderMarkdown, safeUrl } from "../src/markdown.js";

const html = (md: string, citation?: (n: number) => Node | null) => {
  const div = document.createElement("div");
  div.appendChild(renderMarkdown(md, { citation }));
  return div;
};

/**
 * Milliseconds of CPU time this thread spends in `run`, for the bounds on rendering time: the clock's time also counts
 * the time other processes held the CPU on a busy machine, which says nothing of the code.
 */
const cpuMs = (run: () => void) => {
  const start = process.threadCpuUsage();
  run();
  const used = process.threadCpuUsage(start);
  return (used.user + used.system) / 1000;
};

const sup = (n: number) => Object.assign(document.createElement("sup"), { textContent: String(n) });
/** The text of each group kept on one line (a citation marker with what goes with it). */
const groups = (md: string) => [...html(md, sup).querySelectorAll("span")].filter((s) => s.style.whiteSpace === "nowrap").map((s) => s.textContent);

describe("renderMarkdown", () => {
  it("a bare e-mail address is a link to write to it, which breaks over lines only after . @ and - (1.0.56)", () => {
    const d = html("E-mail: anagrafe@comune.example.it, PEC **protocollo-generale@pec.example.it**. Oppure (urp@example.org).");
    const a = [...d.querySelectorAll("a")];
    expect(a.map((x) => [x.getAttribute("href"), x.textContent])).toEqual([
      ["mailto:anagrafe@comune.example.it", "anagrafe@comune.example.it"],
      ["mailto:protocollo-generale@pec.example.it", "protocollo-generale@pec.example.it"],
      ["mailto:urp@example.org", "urp@example.org"],
    ]);
    // Writing opens no page.
    expect(a[0]!.hasAttribute("target")).toBe(false);
    expect(a[1]!.innerHTML).toBe("protocollo-<wbr>generale@<wbr>pec.<wbr>example.<wbr>it");
    expect(d.textContent).toBe("E-mail: anagrafe@comune.example.it, PEC protocollo-generale@pec.example.it. Oppure (urp@example.org).");
  });

  it("no link where only a part of an address was read, nor inside another link", () => {
    for (const text of [
      ...["d'amico@example.it", "d\u2019amico@example.it", "nicol\u00f2.rossi@example.it", "nicolo\u0300.rossi@example.it", "uffici/urp@example.it", "nome@example", "nome@example.i", "@utente", "a@b.c.d"],
      // A domain with an accent, two addresses run together, a handle, a file's name, an escaped header (review of 1.0.56).
      ...["info@comune.forl\u00ec.it", "info@citt\u00e0.example.it", "anagrafe@comune.it-tributi@comune.it", "@comune@social.example.it", "logo@2x.png", "foto@home.jpg"],
      ...["a%0abcc%3aaltro@example.it", "a%0abcc%3a@example.it", "info@example.it.Orari", "a..b@example.it", "nome.@example.it", "info@-example.it"],
    ]) {
      expect(html(text).querySelector("a"), text).toBeNull();
      expect(html(text).textContent).toBe(text);
    }
    const d = html("[info@example.org](mailto:info@example.org) e [https://www.example.org/a](https://www.example.org/a)");
    expect(d.querySelectorAll("a")).toHaveLength(2);
    expect(d.querySelector("a a")).toBeNull();
    expect(d.querySelector("a")!.innerHTML).toBe("info@<wbr>example.<wbr>org");
    expect(d.querySelectorAll("a")[1]!.textContent).toBe("example.org/a");
    // In code it stays as written.
    expect(html("`info@example.org`").querySelector("a")).toBeNull();
  });

  it("an address with a hyphen or a plus, at a sentence's end, in brackets, in a table, by itself in capitals, in Japanese: a link to the whole of it (1.0.56)", () => {
    const linked = (md: string) => [...html(md).querySelectorAll("a")].map((a) => a.getAttribute("href"));
    for (const [md, ...to] of [
      ["Ufficio: ufficio-tributi@comune-di.example.it.", "ufficio-tributi@comune-di.example.it"],
      ["Scrivere a nome+pratica@example.it!", "nome+pratica@example.it"],
      ["(info@example.it), [urp@example.it], <pec@example.it>, \u00abprotocollo@example.it\u00bb", "info@example.it", "urp@example.it", "pec@example.it", "protocollo@example.it"],
      ["| Ufficio | E-mail |\n|---|---|\n| Anagrafe | anagrafe@example.it |\n| Tributi | tributi@example.it, imu@example.it |", "anagrafe@example.it", "tributi@example.it", "imu@example.it"],
      ["INFO@EXAMPLE.IT", "INFO@EXAMPLE.IT"],
      ["\u304a\u554f\u3044\u5408\u308f\u305b\u306finfo@example.jp\u307e\u3067", "info@example.jp"],
    ] as [string, ...string[]][])
      expect(linked(md), md).toEqual(to.map((x) => `mailto:${x}`));
  });

  it("a long text made to look like addresses is read in a time that grows with its length only (1.0.56)", () => {
    const took = (text: string) => {
      const t = performance.now();
      html(text);
      return performance.now() - t;
    };
    for (const part of ["a", "a@", "a.", "a@b.", "a@b.it-", "b-"]) {
      const text = (n: number) => `a@${part.repeat(n / part.length)}`;
      took(text(20_000));
      // Eight times the text: 64 times the time if it grew with the square.
      expect(took(text(400_000)), part).toBeLessThan(24 * Math.max(took(text(50_000)), 10));
    }
  });

  it("never interprets HTML", () => {
    const d = html('<img src=x onerror="alert(1)"> <script>alert(2)</script> **bold**');
    expect(d.querySelector("img")).toBeNull();
    expect(d.querySelector("script")).toBeNull();
    expect(d.textContent).toContain("<img src=x");
    expect(d.querySelector("strong")?.textContent).toBe("bold");
  });

  it("only links safe protocols", () => {
    const d = html("[a](javascript:alert(1)) [b](https://example.com/x) [c](data:text/html,hi) see https://example.org/page.");
    const links = [...d.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(links).toEqual(["https://example.com/x", "https://example.org/page"]);
    expect(d.querySelector("a")?.getAttribute("rel")).toContain("noopener");
    expect(safeUrl("javascript:alert(1)")).toBeNull();
    expect(safeUrl("/relative")).toBeNull();
  });

  it("renders blocks", () => {
    const d = html("# Title\n\nPara one\nline two\n\n- a\n- b `code`\n\n1. first\n2. second\n\n```js\nconst x = 1 < 2;\n```\n\n> quote");
    expect(d.querySelector("h3")?.textContent).toBe("Title");
    expect(d.querySelector("p")?.innerHTML).toContain("<br>");
    expect(d.querySelectorAll("ul li")).toHaveLength(2);
    expect(d.querySelectorAll("ol li")).toHaveLength(2);
    expect(d.querySelector("pre code")?.textContent).toBe("const x = 1 < 2;");
    expect(d.querySelector("blockquote")?.textContent).toContain("quote");
  });

  it("renders tables", () => {
    const d = html("| Plan | Price |\n|---|---:|\n| Free | 0 |\n| Pro | 10 |");
    expect(d.querySelectorAll("th")).toHaveLength(2);
    expect(d.querySelectorAll("tbody tr")).toHaveLength(2);
  });

  it("tolerates an unterminated code fence while streaming", () => {
    const d = html("Try:\n\n```bash\nnpm i");
    expect(d.querySelector("pre code")?.textContent).toBe("npm i");
  });

  it("turns [n] into citation nodes but keeps [text](url) links", () => {
    const seen: number[] = [];
    const d = html("Do this [1][2]. See [docs](https://e.com).", (n) => {
      seen.push(n);
      const s = document.createElement("sup");
      s.textContent = String(n);
      return s;
    });
    expect(seen).toEqual([1, 2]);
    expect(d.querySelectorAll("sup")).toHaveLength(2);
    expect(d.querySelector("a")?.textContent).toBe("docs");
  });

  it("keeps the word before a citation marker and the punctuation after it on the marker's line", () => {
    const d = html("Open until 17 [1]. Also [2]), and [3] here.", sup);
    const [one, two, three] = [...d.querySelectorAll("sup")];
    expect(one!.parentElement!.style.whiteSpace).toBe("nowrap");
    expect(one!.parentElement!.textContent).toBe("17 1.");
    expect(two!.parentElement!.textContent).toBe("Also 2),");
    expect(three!.parentElement!.textContent).toBe("and 3");
    expect(d.textContent).toBe("Open until 17 1. Also 2), and 3 here.");
  });

  it("a number never starts a line: the word, every marker after it and the punctuation in one group", () => {
    expect(groups("Aperto dal lunedì al venerdì [1][2].")).toEqual(["venerdì 12."]);
    expect(groups("Vedi gli orari [1] [2], poi (anagrafe[3]).")).toEqual(["orari 1 2,", "(anagrafe3)."]);
    expect(groups("Si paga con PagoPA [2], [3]; o allo sportello [1].")).toEqual(["PagoPA 2, 3;", "sportello 1."]);
    expect(groups("Aperto [1], e chiuso [2].")).toEqual(["Aperto 1,", "chiuso 2."]);
    // Chinese, Japanese and Korean break between any two characters: the last two, and full-width punctuation.
    expect(groups("办理时间为周一至周五[1]。")).toEqual(["周五1。"]);
    expect(groups("窓口は平日に開いています[2]、ご確認ください")).toEqual(["ます2、"]);
    expect(groups("민원실은 평일에 엽니다[3].")).toEqual(["니다3."]);
    // Inside emphasis, the word in the same element.
    expect(groups("**Orari [1]**")).toEqual(["Orari 1"]);
    expect(html("**Orari [1]**", sup).querySelector("strong > span > sup")).not.toBeNull();
    // A marker that is a link's text is not a citation.
    expect(groups("Vedi [1][2](https://e.it/x).")).toEqual(["Vedi 1"]);
  });

  it("keeps four markers together at most: the next ones start a group of their own", () => {
    expect(groups("Vedi [1][2][3][4][5][6].")).toEqual(["Vedi 1234", "56."]);
    expect(groups("Vedi [1], [2], [3], [4], [5].")).toEqual(["Vedi 1, 2, 3, 4,", "5."]);
  });

  it("leaves the marker alone after code, a link or emphasis (not plain text), as before", () => {
    expect(groups("Il codice `URP-12` [1].")).toEqual(["1."]);
    expect(groups("Vedi [la pagina](https://e.it/x) [1].")).toEqual(["1."]);
    expect(groups("Vedi [la pagina](https://e.it/x)[1].")).toEqual(["1."]);
    expect(groups("Gli **orari** [1].")).toEqual(["1."]);
    expect(groups("[1] all'inizio")).toEqual(["1"]);
  });

  it("keeps only the end of a long word made of letters, never between a letter and its accent or inside an emoji", () => {
    expect(groups(`${"x".repeat(40)} [1].`)).toEqual([`${"x".repeat(12)} 1.`]);
    const accent = `aaaaa${"é"}${"b".repeat(11)} [1]`; // the 12th character back is the accent
    expect(groups(accent)).toEqual([`${"b".repeat(11)} 1`]);
    const emoji = `${"😀".repeat(8)}a [1]`;
    expect(groups(emoji)).toEqual(["a 1"]);
    expect(html(emoji, sup).textContent).toBe(`${"😀".repeat(8)}a 1`);
    // Nothing joined after an emoji or a symbol: a flag, a skin tone, a sign stay whole.
    expect(groups("ab🇮🇹👍👍👍👍👍[1]")).toEqual(["1"]);
    expect(groups("Grazie 👍🏽[1]")).toEqual(["1"]);
    expect(groups("Costa 20 €[1].")).toEqual(["1."]);
    expect(groups("ok❤️[1]")).toEqual(["1"]);
  });

  it("cuts a word only where a character ends, as Intl.Segmenter finds it, in any script", () => {
    // Accents, emoji with modifiers and joiners, flags, keycaps, Indic conjuncts, Thai, Hangul jamo, Arabic number signs.
    const parts = ["a", "é", "e\u0301", "7", "(", ".", "€", "👍", "👍🏽", "🇮🇹", "\u2764\ufe0f", "#\ufe0f\u20e3", "👨\u200d👩", "\u0915\u094d\u0937", "\u0915\u094d\u200d\u0937", "\u0e01\u0e33", "\u0e33", "\u1100\u1161\u11a8", "\u1161", "\u1100", "\u0600\u0661\u0662", "\uff76\uff9e", "\uff9e", "中", "\u200c"];
    const seg = new Intl.Segmenter();
    let seed = 7;
    const pick = () => parts[(seed = (seed * 48271) % 2147483647) % parts.length]!;
    for (let k = 0; k < 2000; k++) {
      let text = "Vedi ";
      for (let n = 1 + (k % 9); n--; ) text += pick();
      const p = html(`${text}[1]`, sup).querySelector("p")!;
      const g = [...p.querySelectorAll("span")].find((s) => s.style.whiteSpace === "nowrap")!;
      const cut = p.textContent!.length - g.textContent!.length;
      const ends = new Set([...seg.segment(text)].map((x) => x.index)).add(text.length);
      if (!ends.has(cut)) expect.fail(`cut at ${cut} in ${JSON.stringify(text)}`);
    }
  });

  it("while streaming, a marker not yet closed stays text until it is", () => {
    expect(groups("Aperto il venerdì [1")).toEqual([]);
    expect(html("Aperto il venerdì [1", sup).textContent).toBe("Aperto il venerdì [1");
    expect(groups("Aperto il venerdì [1]")).toEqual(["venerdì 1"]);
  });

  it("renders many citations and long words in linear time", () => {
    const inputs: Record<string, (n: number) => string> = {
      "many markers": (n) => "parola [1]. ".repeat(n / 12),
      "markers in a row": (n) => `x ${"[1]".repeat(n / 3)}.`,
      "long words": (n) => `${"x".repeat(n / 2)} ${"y".repeat(n / 2)} [1]`,
      "a long word, then a short one": (n) => `${"x".repeat(n)} y [1]`,
      "long spaces": (n) => `a${" ".repeat(n)}[1]${" ".repeat(n)}[2]`,
    };
    const time = (src: string) => {
      const t0 = performance.now();
      html(src, sup);
      return performance.now() - t0;
    };
    for (const [name, make] of Object.entries(inputs)) {
      const full = time(make(48_000));
      // A slow machine may take longer: only time that grows faster than the text fails.
      if (full < 400) continue;
      const quarter = time(make(12_000));
      expect(full, `${name}: ${Math.round(full)} ms, ${Math.round(quarter)} ms for a quarter`).toBeLessThan(8 * quarter + 200);
    }
  }, 60_000);

  it("a marker with nothing to show stays text, its punctuation too", () => {
    expect(html("Unknown [9]. Next", () => null).textContent).toBe("Unknown [9]. Next");
    expect(html("No sources [1], here.").textContent).toBe("No sources [1], here.");
  });

  it("strips citation markers for copy", () => {
    expect(plainText("Hello [1] world [2][3].")).toBe("Hello world.");
  });

  it("plain text for screen readers has no Markdown", () => {
    const md = "### Orari\n\nVedi la [pagina dei servizi](https://e.it/servizi) [1], il codice `URP-12` e **gli orari** di *oggi*.\n\n| A | B |\n|---|---|\n| 1 | 2 |";
    const text = plainText(md);
    // A table: its cells apart by tabs, a row a line (1.0.55).
    expect(text).toBe("Orari\n\nVedi la pagina dei servizi, il codice URP-12 e gli orari di oggi.\n\nA\tB\n1\t2");
    expect(plainText("[sito](https://e.it/x)", { urls: true })).toBe("sito (https://e.it/x)");
    expect(plainText("snake_case_name e 2 * 3 * 4")).toBe("snake_case_name e 2 * 3 * 4");
  });
});

describe("links", () => {
  it("lets the caller decide how links open", () => {
    const d = document.createElement("div");
    d.appendChild(renderMarkdown("[a](https://e.com/x) e https://e.org/y", { link: (a) => a.setAttribute("data-done", "1") }));
    const links = [...d.querySelectorAll("a")];
    expect(links.map((a) => a.getAttribute("data-done"))).toEqual(["1", "1"]);
    expect(links[0]!.hasAttribute("target")).toBe(false);
  });

  it("shows the real address when the text names another one", () => {
    const d = html(
      "[https://www.example.org/pagamenti](https://evil.example/x) [www.example.org](https://example.org/a) [example.org](https://servizi.example.org/b) [info@example.org](mailto:x@evil.example) [modulo.pdf](https://example.org/m.pdf) [Pagamenti](https://evil.example/y)",
    );
    const a = [...d.querySelectorAll("a")];
    expect(a.map((x) => x.textContent)).toEqual(["evil.example/x", "www.example.org", "example.org", "x@evil.example", "modulo.pdf", "Pagamenti"]);
    expect(a[0]!.getAttribute("href")).toBe("https://evil.example/x");
  });

  it("shows a bare address without scheme, www, parameters or a long path, and links the whole address", () => {
    const d = html(
      `Prenota: https://www.portal.example.com/prenotazione-appuntamento?id_office=41&service=1091. Scheda: https://example.org/servizi/salute-benessere-e-assistenza/richiesta-servizio-assistenza-domiciliare-sad e https://example.org/ o https://e.it/${"x".repeat(60)}`,
    );
    const a = [...d.querySelectorAll("a")];
    expect(a.map((x) => x.textContent)).toEqual([
      "portal.example.com/prenotazione-appuntamento",
      "example.org/…/richiesta-servizio-assistenza-domiciliare-sad",
      "example.org",
      `e.it/…/${"x".repeat(47)}…`,
    ]);
    expect(a[0]!.getAttribute("href")).toBe("https://www.portal.example.com/prenotazione-appuntamento?id_office=41&service=1091");
  });

  it("shows a link alone in its paragraph as a button, not one in a sentence, a list or a bare address", () => {
    const cite = (n: number) => Object.assign(document.createElement("a"), { textContent: String(n) });
    const d = html(
      [
        "Per il SAD:",
        "[Prenota l'appuntamento](https://e.it/p?id=1) [1]",
        "**[Paga online](https://e.it/pay)**",
        "Oppure [scrivi all'ufficio](mailto:u@e.it).",
        "- [Modulo](https://e.it/m)",
        "https://e.it/x",
        "[a](javascript:x) [2]",
        "[Uno](https://e.it/1)\n[Due](https://e.it/2)",
      ].join("\n\n"),
      cite,
    );
    expect([...d.querySelectorAll("a.ga-link-action")].map((a) => a.textContent)).toEqual(["Prenota l'appuntamento", "Paga online"]);
  });

  /** Each paragraph as [its text, the text of its button or null]. */
  const paras = (md: string) => [...html(md, sup).querySelectorAll("p")].map((p) => [p.textContent, p.querySelector("a.ga-link-action")?.textContent ?? null]);

  it("shows one link after a closing colon as a button on its own line, with its source numbers", () => {
    const sad = "https://www.portal.example.com/prenotazione-appuntamento?id_office=41&service=1091";
    const d = html(
      `Puoi prenotare un appuntamento con l'ufficio responsabile del servizio SAD (Segreteria) tramite questo link: [Prenota un appuntamento per il SAD](${sad}) [1]\n\n` +
        "Per informazioni sul servizio puoi consultare la pagina [Richiesta Servizio Assistenza Domiciliare (SAD)](https://www.portal.example.com/servizi/sad) [1]",
      sup,
    );
    const p = [...d.querySelectorAll("p")];
    expect(p.map((x) => x.textContent)).toEqual([
      "Puoi prenotare un appuntamento con l'ufficio responsabile del servizio SAD (Segreteria) tramite questo link:",
      "Prenota un appuntamento per il SAD 1",
      "Per informazioni sul servizio puoi consultare la pagina Richiesta Servizio Assistenza Domiciliare (SAD) 1",
    ]);
    const button = p[1]!.querySelector("a.ga-link-action");
    expect(button?.getAttribute("href")).toBe(sad);
    expect(p[1]!.querySelector("sup")?.textContent).toBe("1");
    // The paragraph of the button keeps its numbers beside it (styles: p.ga-action).
    expect(p.map((x) => x.className)).toEqual(["", "ga-action", ""]);
    // No colon before it: an ordinary link in the sentence.
    expect(p[2]!.querySelector("a")?.className).toBe("");
  });

  it("finds the closing colon also full-width, bold, before a line break or with a period after the link", () => {
    expect(paras("Per il SAD: **[Prenota](https://e.it/p)** [1]")).toEqual([
      ["Per il SAD:", null],
      ["Prenota 1", "Prenota"],
    ]);
    expect(paras("**Prenota online:** [Prenota](https://e.it/p)")).toEqual([
      ["Prenota online:", null],
      ["Prenota", "Prenota"],
    ]);
    expect(paras("预约服务：[预约](https://e.it/p)")).toEqual([
      ["预约服务：", null],
      ["预约", "预约"],
    ]);
    expect(paras("Riga uno\nPuoi prenotare qui:\n[Prenota](https://e.it/p) [1]")).toEqual([
      ["Riga unoPuoi prenotare qui:", null],
      ["Prenota 1", "Prenota"],
    ]);
    expect(paras("Puoi prenotare qui: [Prenota](https://e.it/p) [1][2].")).toEqual([
      ["Puoi prenotare qui:", null],
      ["Prenota 12.", "Prenota"],
    ]);
    expect(groups("Puoi prenotare qui: [Prenota](https://e.it/p) [1][2].")).toEqual(["12."]);
  });

  it("keeps a link after a colon in the text when it is not the paragraph's only link, ends no sentence, or is in a list or table", () => {
    const md = [
      "Vedi [la pagina](https://e.it/a) oppure prenota qui: [Prenota](https://e.it/p)",
      "Vai su https://e.it o prenota qui: [Prenota](https://e.it/p)",
      "Due link: [Uno](https://e.it/1) [Due](https://e.it/2)",
      "Prenota qui: [Prenota](https://e.it/p) entro venerdì.",
      "Prenota qui:\n[Prenota](https://e.it/p)\n[Altro](https://e.it/x)",
      "Senza due punti\n[Prenota](https://e.it/p)",
      "Prenota qui: [Prenota](https://e.it/p)\n[1]",
      "[Prenota](https://e.it/p)\n[1]",
      "- Prenota qui: [Prenota](https://e.it/p) [1]",
      "- Prenota qui: [Prenota](https://e.it/p)\n  - dettaglio",
      "- [Modulo](https://e.it/m)\n  - dettaglio",
      "| Servizio | Link |\n|---|---|\n| SAD | Prenota: [Prenota](https://e.it/p) |",
    ].join("\n\n");
    const d = html(md, sup);
    expect(d.querySelector("a.ga-link-action")).toBeNull();
    expect(d.querySelectorAll("a")).toHaveLength(16);
    // Nothing split off: one paragraph each (the two list items with a nested list hold one too).
    expect(d.querySelectorAll("p")).toHaveLength(10);
  });

  it("reads a bare address without its parameters, and copies it whole", () => {
    const md = "Prenota qui: https://www.e.it/prenota?id=4&s=9 [1].";
    expect(plainText(md)).toBe("Prenota qui: e.it/prenota.");
    expect(plainText(md, { urls: true })).toBe("Prenota qui: https://www.e.it/prenota?id=4&s=9.");
  });

  it("renders a link with a malformed percent escape instead of throwing", () => {
    const d = html("Scrivi a [support%ops@example.com](mailto:support%ops@example.com) oppure [x%zz.it](https://x.it/%zz).");
    const a = [...d.querySelectorAll("a")];
    expect(a.map((x) => x.textContent)).toEqual(["support%ops@example.com", "x%zz.it"]);
    expect(a[0]!.getAttribute("href")).toBe("mailto:support%ops@example.com");
    expect(d.textContent).toContain("Scrivi a");
  });

  it("renders a long run of backticks quickly", () => {
    // Took 6.6 s with a regex for code spans (cubic time).
    const run = `x ${"`".repeat(4000)}`;
    for (const src of [run, "a`".repeat(3000), "``x".repeat(2000) + "`", `${"*a ".repeat(1500)}`, ":[".repeat(3000)]) expect(cpuMs(() => html(src))).toBeLessThan(250);
    expect(html(run).textContent).toBe(run);
  });

  it("keeps code spans whole, also inside emphasis and with backticks inside", () => {
    const d = html("**see `a*b` here** and ``x ` y`` end `open");
    expect(d.querySelector("strong code")?.textContent).toBe("a*b");
    expect([...d.querySelectorAll("code")].map((c) => c.textContent)).toEqual(["a*b", "x ` y"]);
    expect(d.textContent).toContain("end `open");
  });
});

describe("headings", () => {
  it("start at the given level and never skip one", () => {
    const d = html("### Orari\n\ntesto\n\n#### Sabato\n\n### Tariffe");
    expect([...d.querySelectorAll("h3,h4,h5,h6")].map((h) => `${h.tagName}:${h.textContent}`)).toEqual(["H3:Orari", "H4:Sabato", "H3:Tariffe"]);
    const e = document.createElement("div");
    e.appendChild(renderMarkdown("# A\n\n## B\n\n```\n# not a heading\n```", { headingLevel: 2 }));
    expect([...e.querySelectorAll("h2,h3,h4")].map((h) => h.tagName)).toEqual(["H2", "H3"]);
  });
});

describe("tables and code", () => {
  it("are named, focusable regions that can scroll", () => {
    const d = document.createElement("div");
    d.appendChild(renderMarkdown("| Giorni | Orario |\n|---|---|\n| lun–ven | 9–12 |\n\n```\ncode\n```", { labels: { table: "Tabella", code: "Codice" } }));
    const wrap = d.querySelector(".ga-table")!;
    expect(wrap.getAttribute("role")).toBe("region");
    expect(wrap.getAttribute("tabindex")).toBe("0");
    expect(wrap.getAttribute("aria-label")).toBe("Tabella");
    expect(wrap.querySelector("th")?.getAttribute("scope")).toBe("col");
    const pre = d.querySelector("pre")!;
    expect([pre.getAttribute("role"), pre.getAttribute("tabindex"), pre.getAttribute("aria-label")]).toEqual(["region", "0", "Codice"]);
  });

  it("each cell carries its column's heading for the cards of a narrow panel, and short cells are marked to stay on one line (1.0.55)", () => {
    const d = html(
      "| Ufficio | Lunedì – Venerdì | **Contatti** |\n|---|---|---|\n| Anagrafe e stato civile | 9:00 – 12:30 | anagrafe@comune.example.it |\n| Tributi | | +39 035 123 4567 | extra |",
    );
    const rows = [...d.querySelectorAll("tbody tr")].map((r) => [...r.querySelectorAll("td")].map((c) => [c.dataset.label ?? null, c.classList.contains("ga-short")]));
    expect(rows).toEqual([
      [["Ufficio", false], ["Lunedì – Venerdì", true], ["Contatti", false]],
      // An empty cell is not short (the card hides it); a cell past the last heading has no label.
      [["Ufficio", true], ["Lunedì – Venerdì", false], ["Contatti", true], [null, true]],
    ]);
    expect([...d.querySelectorAll("th")].map((c) => c.classList.contains("ga-short"))).toEqual([true, true, true]);
    // The heading's words, not its Markdown.
    expect(d.querySelector("td:nth-child(3)")!.dataset.label).toBe("Contatti");
    // Nothing in an empty cell, so :empty hides it in a card.
    expect(d.querySelectorAll("tbody tr")[1]!.querySelectorAll("td")[1]!.childNodes).toHaveLength(0);
  });

  it("says each element's table role again, so a table shown as cards stays a table for screen readers", () => {
    const d = html("| Ufficio | Orari |\n|---|---|\n| Anagrafe | 9:00 – 12:30 |\n| Tributi | 9:00 – 12:00 |");
    const roles = (sel: string) => [...d.querySelectorAll(sel)].map((e) => e.getAttribute("role"));
    expect(roles("table")).toEqual(["table"]);
    expect(roles("thead, tbody")).toEqual(["rowgroup", "rowgroup"]);
    expect(roles("tr")).toEqual(["row", "row", "row"]);
    expect(roles("th")).toEqual(["columnheader", "columnheader"]);
    expect(roles("td")).toEqual(["cell", "cell", "cell", "cell"]);
    // Plain headings: cards in a narrow panel.
    expect(d.querySelector(".ga-table")!.classList.contains("ga-table-grid")).toBe(false);
  });

  it("with cellLabels, a cell with something in it starts with its heading for a card, hidden from screen readers", () => {
    const md = "| Ufficio | Orari |\n|---|---|\n| Anagrafe | 9:00 |\n| Tributi | |";
    const div = document.createElement("div");
    div.appendChild(renderMarkdown(md, { cellLabels: true }));
    const cells = [...div.querySelectorAll("td")].map((c) => [c.querySelector(".ga-cell-label")?.textContent ?? null, c.querySelector(".ga-cell-label")?.getAttribute("aria-hidden") ?? null]);
    expect(cells).toEqual([["Ufficio: ", "true"], ["Orari: ", "true"], ["Ufficio: ", "true"], [null, null]]);
    // Without it (the console's tables have no cards): nothing added.
    expect(html(md).querySelector(".ga-cell-label")).toBeNull();
  });

  it("keeps a table whose headings hold a link as a grid: cards hide the headings, and a hidden link would still take focus", () => {
    const d = html("| Ufficio | [Prenotazioni](https://example.org/book) |\n|---|---|\n| Anagrafe | Obbligatoria |");
    expect(d.querySelector(".ga-table")!.classList.contains("ga-table-grid")).toBe(true);
    // A link in a cell is seen with its card: still cards.
    const cell = html("| Ufficio | Prenotazioni |\n|---|---|\n| Anagrafe | [Prenota](https://example.org/book) |");
    expect(cell.querySelector(".ga-table")!.classList.contains("ga-table-grid")).toBe(false);
  });
});

describe("citationNumbers", () => {
  it("numbers cited passages in order of first appearance", () => {
    expect([...citationNumbers("Closed [6]. Buses [6][4]. Link [x](/a) and [9].", new Set([4, 6]))]).toEqual([[6, 1], [4, 2]]);
    expect([...citationNumbers("A [3] b [3] c [1]")]).toEqual([[3, 1], [1, 2]]);
  });
});

describe("images and addresses with parentheses", () => {
  it("an image is never loaded: a link named by its text, or only its text when the address is not allowed", () => {
    const d = html("![Map of the office](https://example.org/map.png) ![](https://example.org/x.png) ![tracker](data:image/png;base64,AAAA) ![js](javascript:alert(1))");
    expect(d.querySelector("img")).toBeNull();
    expect([...d.querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      ["Map of the office", "https://example.org/map.png"],
      ["example.org/x.png", "https://example.org/x.png"],
    ]);
    expect(d.textContent).toContain("tracker");
    expect(d.textContent).not.toContain("data:");
    expect(d.textContent).not.toContain("alert");
  });

  it("an image whose text names another site shows the real address", () => {
    const a = html("![www.bank.example](https://evil.example/x.png)").querySelector("a")!;
    expect(a.textContent).toBe("evil.example/x.png");
  });

  it("addresses with parentheses stay whole, and nothing is left over", () => {
    const d = html("See [Rome](https://en.wikipedia.org/wiki/Rome_(city)) and [file](data:text/plain;charset=utf-8,(hello)).");
    expect(d.querySelector("a")!.getAttribute("href")).toBe("https://en.wikipedia.org/wiki/Rome_(city)");
    expect(d.querySelectorAll("a")).toHaveLength(1);
    expect(d.textContent).toBe("See Rome and file.");
  });

  it("plain text: images and links become their text", () => {
    expect(plainText("![Map](https://e.it/m.png) and [x](data:text/html,(a))")).toBe("Map and x");
    expect(plainText("![Map](https://e.it/m.png)", { urls: true })).toBe("Map (https://e.it/m.png)");
    expect(plainText("[x](data:text/html,(a))", { urls: true })).toBe("x");
  });
});

describe("collapseCitations (1.0.50)", () => {
  it("keeps one marker per source in a paragraph, at its last place, tight to the word", () => {
    expect(collapseCitations("Gli assegni [1], il servizio SAD [1] e la rateizzazione IMU o TARI [1].")).toBe("Gli assegni, il servizio SAD e la rateizzazione IMU o TARI.[1]");
    expect(collapseCitations("A [1] e B [2], poi C [1].")).toBe("A e B,[2] poi C.[1]");
    expect(collapseCitations("Uno [1][2].")).toBe("Uno.[1][2]");
  });

  it("counts a whole list as one block, and each paragraph on its own", () => {
    expect(collapseCitations("- Uno [1]\n- Due [1]\n- Tre [1]\n\nAltro [1].")).toBe("- Uno\n- Due\n- Tre[1]\n\nAltro.[1]");
  });

  it("leaves links, code and text without markers as they are", () => {
    expect(collapseCitations("[Prenota](https://example.com/a) [1] e [Paga](https://example.com/b) [1].")).toBe("[Prenota](https://example.com/a) e [Paga](https://example.com/b).[1]");
    const code = "Esempio:\n\n```\nx [1] y [1]\n\nz [1]\n```\n\nFine [1] e [1].";
    expect(collapseCitations(code)).toBe("Esempio:\n\n```\nx [1] y [1]\n\nz [1]\n```\n\nFine e.[1]");
    expect(collapseCitations("Nessuna fonte.\n\n\nRiga.")).toBe("Nessuna fonte.\n\n\nRiga.");
  });

  it("takes linear time on a long answer", () => {
    const long = "Parola [1] ".repeat(20_000);
    expect(cpuMs(() => collapseCitations(long))).toBeLessThan(200);
  });
});

describe("copy keeps tables (1.0.55)", () => {
  it("a table's cells apart by tabs, one row a line, no line of dashes", () => {
    const md = "Orari:\n\n| Ufficio | Giorni | Ore |\n|---|:---:|---|\n| **Anagrafe** | lun-ven | 9-12 [1] |\n| Tributi | mar | 9-12 |\n\nFine.";
    expect(plainText(md, { urls: true })).toBe("Orari:\n\nUfficio\tGiorni\tOre\nAnagrafe\tlun-ven\t9-12\nTributi\tmar\t9-12\n\nFine.");
  });

  it("leaves a table written inside code as it is", () => {
    expect(plainText("```\n| a | b |\n|---|---|\n| 1 | 2 |\n```")).not.toContain("\t");
  });
});

describe("numbers inside code or addresses are no sources (1.0.55)", () => {
  it("are not numbered, also while the answer streams", () => {
    expect([...citationNumbers("Usa `elenco[1]` e vedi [2].")]).toEqual([[2, 1]]);
    expect([...citationNumbers("```\nx = a[3]\n```\nVedi [4] e [3].")]).toEqual([
      [4, 1],
      [3, 2],
    ]);
    expect([...citationNumbers("```\nx = a[3]\n")]).toEqual([]);
    expect([...citationNumbers("[modulo](https://e.it/a[5]) e [6]; https://e.it/b[7] e [8]")]).toEqual([
      [6, 1],
      [8, 2],
    ]);
  });

  it("are left as they are when markers are collapsed", () => {
    expect(collapseCitations("Usa `x[1]` e poi [1].")).toBe("Usa `x[1]` e poi.[1]");
    expect(collapseCitations("Vedi [la pagina](https://e.it/a[1]) [1] e altro [1].")).toBe("Vedi [la pagina](https://e.it/a[1]) e altro.[1]");
  });
});

describe("an answer still being written (1.0.59)", () => {
  const text = [
    "Per la **carta d'identità** serve un *vero* appuntamento, **subito *o* dopo**.",
    "### I **documenti**",
    "- la carta;\n- una **fototessera**, a colori;",
    "Puoi [prenotare **online**](https://www.example.com/a_(b)?x=1) o usare ``CIE ` 3`` e `b*c`.",
    "1. Scegli: 5 * 3 = 15\n2. *Conferma* l'orario.",
    "| Giorno | **Orario** |\n|:--|---|\n| Lunedì | *9:00* |",
    "> cita **me**",
    "```js\nlet a;\n```",
    "Fine.",
  ].join("\n\n");
  /** What shows of the text, that of code apart. */
  const shown = (md: string) => {
    const div = html(md);
    for (const c of div.querySelectorAll("code")) c.remove();
    return div;
  };

  it("shows no sign of its Markdown after any character, and draws nothing empty", () => {
    for (const stopped of [false, true])
      for (let i = 1; i <= text.length; i++) {
        const div = shown(begun(text.slice(0, i), stopped));
        // Stopped right after a word in brackets: the words may be meant so ("[email]"), and stay as written.
        if (stopped && text[i - 1] === "]") continue;
        const at = JSON.stringify(text.slice(Math.max(0, i - 20), i));
        expect(div.textContent!.replace("5 * 3", "").replace(/5 \*? ?$/, ""), at).not.toMatch(/[*`#|[\]>]|https?:|^\s*[-\d]\s*$/);
        for (const e of div.querySelectorAll("li, strong, em, h3, h4, a")) expect(e.textContent!.trim(), at).not.toBe("");
      }
  });

  /** Every letter with the elements it stands in. */
  const letters = (md: string) => {
    const out: string[] = [];
    const walk = (n: Node, at: string) => {
      for (const c of n.childNodes) {
        if (c.nodeType === Node.TEXT_NODE) for (const ch of c.textContent!.replace(/\s/g, "")) out.push(`${ch} ${at}`);
        else walk(c, `${at}>${(c as Element).tagName}`);
      }
    };
    walk(html(md), "");
    return out;
  };

  it.each([
    // Stars that are no signs: a note's, a product's, those of a file name.
    ["notes", "Costa 22 €*, ridotto 10 €* o 5€** (IVA inclusa).\n\n*esclusi i diritti di segreteria\n\n**solo il giovedì"],
    ["a star in brackets", "I campi con l'asterisco (*) sono obbligatori, con due (**) no, e **questi** sì."],
    ["a product", "Sono 5 * 3 = 15 metri, cioè 5*3 o 5 *3, il **doppio**."],
    ["file names", "Cerca *.pdf oppure *.docx nella *cartella* giusta."],
    // Signs one into the other.
    ["bold and italic", "Serve ***subito*** la carta."],
    ["an italic at a bold's end", "Serve **la carta *vera*** e poi *altro*."],
    ["a bold in an italic", "Nota *questo **molto** importante* qui, *e **questo***, **la *carta* nuova**."],
    ["an italic of one letter", "Scegli *a* oppure *b*, **mai *a* e *b* insieme**, *non prima*."],
    // Lists with stars, whose first word is bold.
    ["a list of stars", "Lista:\n* uno\n*   **due**: x\n* *tre*\n* **quattro *e* cinque**"],
    ["numbers", "Passi:\n1. Uno\n2. Due\n10. Dieci"],
    // A table right under its sentence, with short dashes.
    ["a table under a sentence", "**Orari**:\n\n| Giorno | Ore |\n| :-: | --- |\n| Lunedì | - |\n| 3. | *9* |"],
    // Numbers with a sign, and an apostrophe.
    ["a bold that begins with a sign", "- Telefono: **+39 035 123 456**\n- Sconto **-10%**, *-5%* il lunedì, *+2 \u20ac* la sera, negli **\u201980**."],
    ["a star before a sign", "Sono 5 *-3 gradi, poi *+ o *- a scelta, **bene**."],
    ["a link with a title", 'Vai [alla pagina](https://e.example/a "Il titolo") e [paga](https://e.example/b).'],
  ])("draws no letter otherwise than when it is done: %s", (_name, md) => {
    const done = letters(md);
    let most = 0;
    for (let i = 1; i <= md.length; i++) {
      const now = letters(begun(md.slice(0, i)));
      expect(now, JSON.stringify(md.slice(0, i))).toEqual(done.slice(0, now.length));
      // Nothing drawn goes away again.
      expect(now.length, JSON.stringify(md.slice(0, i))).toBeGreaterThanOrEqual(most);
      most = now.length;
    }
    expect(letters(begun(md))).toEqual(done);
  });

  it("begins a table right under a line of text, while written as when it is done", () => {
    const md = "Ecco gli orari:\n| Giorno | Ore |\n|---|---|\n| Lunedì | 9 |";
    expect(html(md).querySelector("p")!.textContent).toBe("Ecco gli orari:");
    expect(html(md).querySelectorAll("tbody td")).toHaveLength(2);
    expect(html(md).textContent).not.toContain("---");
    expect(html(begun(md.slice(0, md.indexOf("Ore")))).querySelector("p")!.textContent).toBe("Ecco gli orari:");
    // A line with bars and no dashes under it is text.
    expect(html("Il valore:\n|x| = 3\ne poi").querySelector("table")).toBeNull();
  });

  it("keeps every star that is no sign, and a number, when the answer is stopped", () => {
    for (const same of ["Costa 22 €*", "Costa 22 €*\n\n*esclusi i diritti", "I campi (*) sono", "10€** (IVA", "ore 9*", "Costa\n18.", "12)", "5 *3 pezzi"]) expect(begun(same, true)).toBe(same);
    // The number of a list that goes on is its sign alone.
    expect(begun("1. Uno\n2.", true)).toBe("1. Uno");
    expect(begun("Vedi ![foto](https://e.exam", true)).toBe("Vedi foto");
    // Signs only just begun, also after an apostrophe or a quotation mark; and one begun before a number's sign.
    for (const [md, kept] of [["Serve **", "Serve"], ["L'ora dell'**", "L'ora dell'"], ["Detto \u00ab*", "Detto \u00ab"], ["Telefono: **+39 035", "Telefono: **+39 035**"], ["Temperatura *-", "Temperatura *-"]]) expect(begun(md!, true).trimEnd()).toBe(kept);
  });

  it("draws a mark begun as it will be, and holds back what may still become something else", () => {
    expect(html(begun("Serve **la carta")).innerHTML).toBe(html("Serve **la carta**").innerHTML);
    expect(html(begun("Serve *la carta")).innerHTML).toBe(html("Serve *la carta*").innerHTML);
    expect(html(begun("Codice `CIE")).innerHTML).toBe(html("Codice `CIE`").innerHTML);
    expect(begun("Puoi [prenotare](https://www.exam")).toBe("Puoi ");
    expect(begun("Serve:\n-")).toBe("Serve:");
    expect(begun("Serve:\n1.")).toBe("Serve:");
    expect(html(begun("| Giorno | Orario |")).querySelector("table")).not.toBeNull();
    // Theirs, not signs: a source's number, an apostrophe, a product.
    for (const same of ["Vedi [1]", "l`arte", "5 * 3", "Vai su https://www.example.com/a*b"]) expect(begun(same)).toBe(same);
  });

  it("keeps the words of a stopped answer, without the signs left open", () => {
    expect(begun("Puoi [prenotare](https://www.exam", true)).toBe("Puoi prenotare");
    expect(begun("Puoi [prenotare", true)).toBe("Puoi prenotare");
    expect(begun("Scrivi a [email]", true)).toBe("Scrivi a [email]");
    expect(begun("Nel 2026 siamo in 12", true)).toBe("Nel 2026 siamo in 12");
    expect(begun("12", true)).toBe("12");
  });

  it("leaves a finished text as it is and stays quick on any input", () => {
    for (const whole of ["**a** e *b*", "- a\n- b", "# T", "[a](https://b.example)", "```\na\n```", "| a |\n|---|\n| b |"]) expect(html(begun(whole)).innerHTML).toBe(html(whole).innerHTML);
    for (const s of ["`".repeat(4000), "a`".repeat(3000), "*a ".repeat(1500), "[a](".repeat(1500), '[a](x "'.repeat(900), "> ".repeat(3000), " ".repeat(6000), `a* ${"*x ".repeat(2000)}`, `a* b\n${"*x\n".repeat(2000)}*x`]) expect(cpuMs(() => begun(s))).toBeLessThan(500);
  });
});
