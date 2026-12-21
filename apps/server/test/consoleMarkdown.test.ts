// @vitest-environment happy-dom
/**
 * Console (1.0.54): an answer in the Inbox, in a conversation's transcript and in the assistant's test chat reads as in
 * the chat (bold, lists, a small [n] for each source), with the widget's renderer, which builds DOM nodes: markup in an
 * answer stays text, and so does Markdown left open.
 */
import { describe, expect, it } from "vitest";
import * as md from "../../../packages/widget/src/markdown.js";
import { answerNode } from "../static/admin/lib/markdown.js";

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
