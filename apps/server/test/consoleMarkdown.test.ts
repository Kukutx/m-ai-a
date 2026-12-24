// @vitest-environment happy-dom
/**
 * Console (1.0.54): an answer in the Inbox, in a conversation's transcript and in the assistant's test chat reads as in
 * the chat (bold, lists, a small [n] for each source), with the widget's renderer, which builds DOM nodes: markup in an
 * answer stays text, and so does Markdown left open.
 */
import { describe, expect, it } from "vitest";
import * as md from "../../../packages/widget/src/markdown.js";
import { answerNode, pageNodes } from "../static/admin/lib/markdown.js";

const HOSTILE = 'Vedi <b>qui</b> <script>alert(1)</script> <img src=x onerror="alert(2)"> e **non chiuso';

describe("answerNode", () => {
  it("renders bold and each source's [n] as the chat does", () => {
    const body = answerNode("Servono **due documenti** [1].\n\n- carta d'identità\n- codice fiscale [2]", md);
    expect(body.classList.contains("md")).toBe(true);
    expect(body.querySelector("strong")?.textContent).toBe("due documenti");
    expect([...body.querySelectorAll("sup.cite")].map((s: Element) => s.textContent)).toEqual(["[1]", "[2]"]);
    expect(body.querySelectorAll("li")).toHaveLength(2);
    expect(body.textContent).not.toContain("**");
  });

  it("keeps markup and Markdown left open as text", () => {
    const body = answerNode(HOSTILE, md);
    for (const tag of ["b", "script", "img", "strong"]) expect(body.querySelector(tag), tag).toBeNull();
    expect(body.textContent).toBe(HOSTILE);
  });

  it("is plain text without the renderer", () => {
    const body = answerNode("**due** [1] <i>x</i>", null);
    expect(body.classList.contains("md")).toBe(false);
    expect(body.children).toHaveLength(0);
    expect(body.textContent).toBe("**due** [1] <i>x</i>");
  });
});

describe("pageNodes: a page's text as the assistant has it", () => {
  const drawn = (text: string) => {
    const box = document.createElement("article");
    box.append(...pageNodes(text, md));
    return box;
  };
  const rowsOf = (box: Element) => [...box.querySelectorAll("tr")].map((r) => [...r.children].map((c) => c.textContent));

  it("draws the rows of a web page's table as a table, next to its text", () => {
    for (const between of ["\n", "\n\n"]) {
      const box = drawn(["Le tariffe:", " | Documento | Euro", " | **Certificato** | 16", " | Copia | ", "Si paga allo sportello."].join(between));
      expect(rowsOf(box)).toEqual([["Documento", "Euro"], ["Certificato", "16"], ["Copia", ""]]);
      expect(box.querySelector("td strong")?.textContent).toBe("Certificato");
      expect(box.textContent).not.toContain("|");
      expect([...box.children].map((c) => c.tagName)).toEqual(["DIV", "TABLE", "DIV"]);
      expect(box.lastElementChild!.textContent).toBe("Si paga allo sportello.");
    }
  });

  it("keeps a row of dashes: a day without hours", () => {
    expect(rowsOf(drawn(" | Lunedì | 9-12\n | - | -\n | Martedì | -"))).toEqual([["Lunedì", "9-12"], ["-", "-"], ["Martedì", "-"]]);
  });

  it("leaves a Markdown table to the renderer, and one cell a row as text", () => {
    const table = drawn("| Documento | Euro |\n| --- | --- |\n| Certificato | 16 |");
    expect(table.querySelectorAll("table")).toHaveLength(1);
    expect(table.querySelectorAll("th")).toHaveLength(2);
    const single = drawn(" | Avviso\n\n | \n\n | Aperto il lunedì");
    expect(single.querySelector("table")).toBeNull();
    expect([...single.querySelectorAll("p")].map((p) => p.textContent)).toEqual(["Avviso", "Aperto il lunedì"]);
  });

  it("keeps markup in a cell as text", () => {
    const box = drawn(` | ${HOSTILE.replaceAll("|", "")} | b`);
    for (const tag of ["b", "script", "img"]) expect(box.querySelector(tag), tag).toBeNull();
    expect(box.querySelector("td")!.textContent).toBe(HOSTILE);
  });
});
