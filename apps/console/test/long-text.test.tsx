// @vitest-environment happy-dom
// Where a long name or address may go on to the next line (shell/LongText.tsx).
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { linePieces, LongText } from "../src/shell/LongText";

afterEach(cleanup);

it.each([
  ["a file's name", "Regolamento_del_18_novembre_approvazione.pdf", ["Regolamento_", "del_", "18_", "novembre_", "approvazione.pdf"]],
  ["an address", "https://modulistica.example.org/anagrafe/moduli-e-documenti/index.html", ["https://", "modulistica.", "example.org/", "anagrafe/", "moduli-", "e-", "documenti/", "index.html"]],
  ["a tool's name", "prenota_appuntamento_sportello", ["prenota_", "appuntamento_", "sportello"]],
  ["an e-mail address: from its «@», its domain whole", "ada.lovelace@comune.example.org", ["ada.", "lovelace", "@comune.example.org"]],
  ["an e-mail address with a long domain", "ada@protocollo-generale.comune.example.org", ["ada", "@protocollo-", "generale.", "comune.", "example.org"]],
  ["a word in a sentence", "Non letta: www.example.org/orari-estivi.", ["Non letta: www.", "example.org/", "orari-", "estivi."]],
  ["figures, dates, short words and initials", "3.500 righe del 18-11-2026, 10.30 e/o S.p.A. v1.0.58", ["3.500 righe del 18-11-2026, 10.30 e/o S.p.A. v1.0.58"]],
  ["nothing", "", [""]],
])("%s", (_, text, pieces) => {
  expect(linePieces(text)).toEqual(pieces);
  expect(pieces.join("")).toBe(text);
});

it("adds no character: what is read and copied is the text", () => {
  const text = "https://modulistica.example.org/anagrafe/moduli-e-documenti/index.html";
  render(<p data-testid="text"><LongText>{text}</LongText></p>);
  const p = screen.getByTestId("text");
  expect(p.textContent).toBe(text);
  expect(p.querySelectorAll("wbr")).toHaveLength(7);
  expect(screen.getByText(text)).toBe(p);
});
