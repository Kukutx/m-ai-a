// @vitest-environment happy-dom
// Where a long name or address may go on to the next line (shell/LongText.tsx).
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { linePieces, LongText } from "../src/shell/LongText";

afterEach(cleanup);

it.each([
  ["a file's name", ["Regolamento_", "del_", "18_", "novembre_", "approvazione.pdf"]],
  ["an address", ["https://", "modulistica.", "example.org/", "anagrafe/", "moduli-", "e-", "documenti/", "index.html"]],
  ["a tool's name", ["prenota_", "appuntamento_", "sportello"]],
  ["an e-mail address: before its «@», its domain whole", ["ada.", "lovelace", "@comune.example.org"]],
  ["an e-mail address with a long domain", ["ada", "@protocollo-", "generale.", "comune.", "example.org"]],
  ["a page's address with an «@»", ["https://", "www.", "example.org/", "@biblioteca-", "comunale/", "orari"]],
  ["a figure", ["3.500"]],
  ["a date", ["18-11-2026,"]],
  ["a version", ["v1.0.58"]],
  ["initials", ["S.p.A."]],
  ["a short word", ["e-mail"]],
  ["a short name with signs", ["(M-AI-A)"]],
  ["a word", ["responsabilizzazione"]],
])("%s", (_, pieces) => {
  expect(linePieces(pieces.join(""))).toEqual(pieces);
});

const lines = (el: HTMLElement) => [...el.querySelectorAll(".long-word")].map((w) => w.textContent);

it("keeps a text as it is, its long names each in one box", () => {
  const text = "Non lette: https://www.example.org/orari-estivi.html e Tariffe_mensa_2026.pdf, 2 su 3.500";
  render(<p data-testid="text"><LongText>{text}</LongText></p>);
  const p = screen.getByTestId("text");
  expect(p.textContent).toBe(text);
  expect(lines(p)).toEqual(["https://www.example.org/orari-estivi.html", "Tariffe_mensa_2026.pdf,"]);
  expect(p.querySelectorAll(".line-may-end").length).toBeGreaterThan(3);
});

it("lets an e-mail address end a line after its «@» on a phone alone", () => {
  render(<p data-testid="text"><LongText>ufficio.relazioni@servizi.comune.example.org</LongText></p>);
  const word = screen.getByTestId("text").querySelector(".long-word")!;
  const ends = [...word.childNodes].map((n) => (n instanceof HTMLElement ? n.className : n.textContent));
  const [any, phone] = ["line-may-end", "max-sm:line-may-end"];
  expect(ends).toEqual(["ufficio.", any, "relazioni", any, "@servizi.", phone, "comune.", phone, "example.org"]);
});

it.each([
  ["a sentence", "Vai alle richieste", "richieste"],
  ["an address", "Fonte: https://www.example.org/anagrafe/index.html", "index.html"],
  ["a last word longer than a dozen letters", "Le responsabilizzazioni", "abilizzazioni".slice(-12)],
])("holds the icon beside the last letters of %s", (_, text, last) => {
  render(<p data-testid="text"><LongText end={<svg />}>{text}</LongText></p>);
  const p = screen.getByTestId("text");
  expect(p.textContent).toBe(text);
  expect(p.querySelectorAll("svg")).toHaveLength(1);
  expect(p.querySelector("svg")!.parentElement!.textContent).toBe(last);
});
