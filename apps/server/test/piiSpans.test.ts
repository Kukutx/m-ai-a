/** piiSpans tells where redactPii masks: written with its places, a text reads as redactPii writes it. */
import { expect, it, vi } from "vitest";
import { piiSpans } from "../src/knowledge/piiSpans.js";
import { PII_PLACEHOLDERS, redactPii } from "../src/lib/pii.js";

/** How many characters redactPii was given. */
const given = vi.hoisted(() => ({ chars: 0 }));
vi.mock("../src/lib/pii.js", async (original) => {
  const pii = await original<typeof import("../src/lib/pii.js")>();
  return { ...pii, redactPii: (text: string) => ((given.chars += text.length), pii.redactPii(text)) };
});

const rendered = (text: string) => {
  let out = "";
  let last = 0;
  for (const s of piiSpans(text)) {
    out += text.slice(last, s.start) + PII_PLACEHOLDERS[s.kind];
    last = s.end;
  }
  return out + text.slice(last);
};

it("gives the place and kind of each detail, in order", () => {
  const text = "Scriva a luca.verdi@example.com o al +39 000 000 0000 (RSSMRA80A00H501U)";
  expect(piiSpans(text).map((s) => [s.kind, text.slice(s.start, s.end)])).toEqual([["email", "luca.verdi@example.com"], ["phone", "+39 000 000 0000"], ["taxId", "RSSMRA80A00H501U"]]);
  expect(piiSpans("Aperto dalle 9 alle 12, art. 12 [1] [email]")).toEqual([]);
});

it("masks exactly what redactPii masks, whatever stands around and between the details", () => {
  const details = ["luca.verdi@example.com", "+39 000 000 0000", "0039 000-000-0000", "RSSMRA80A00H501U", "IT60 X054 2811 1010 0000 0123 456", "4111 1111 1111 1111", "P.IVA 01234567897", "3330004321"];
  const between = [" ", ", ", "\n", " / ", "; ", " [email] ", " [", "] ", " e ", "\n\n- ", " pratica ", " aa aa ", ". ", "|"];
  let seed = 7;
  const pick = <T,>(of: readonly T[]) => of[(seed = (seed * 1103515245 + 12345) % 2147483648) % of.length]!;
  for (let i = 0; i < 1500; i++) {
    const text = Array.from({ length: 1 + (i % 6) }, () => pick(between) + pick(details)).join("") + pick(between);
    expect(rendered(text), JSON.stringify(text)).toBe(redactPii(text));
  }
});

it("finds the end of a long row of numbers masked whole, and the places after it", () => {
  const row = "Tel. 47028/18377 26615/46304-57460 34785 84926 21123 59884 51094/23959 20267 / / 69033 21012/34615 24045 39378 962";
  const text = `${row}-4111 1111 1111 1111 luca@example.com `;
  expect(rendered(text)).toBe(redactPii(text));
  expect(piiSpans(text).map((s) => text.slice(s.start, s.end)).slice(-2)).toEqual(["4111 1111 1111 1111", "luca@example.com"]);
});

it("gives the places in a long list whose details stand against each other", () => {
  const list = (line: string, details: readonly string[]) => {
    const text = line.repeat(120);
    given.chars = 0;
    const spans = piiSpans(text);
    expect(spans.map((s) => text.slice(s.start, s.end)), line).toEqual(Array.from({ length: 120 }, () => details).flat());
    // By what is read, not by a clock: some times the text, however long the list.
    expect(given.chars / text.length, line).toBeLessThan(100);
  };
  list("3330004321\n", ["3330004321"]);
  list("3330004321\t", ["3330004321"]);
  list("luca@example.com\n", ["luca@example.com"]);
  list("3330004321luca@example.com;", ["3330004321luca@example.com"]);
  list("IT60X0542811101000000123456\n", ["IT60X0542811101000000123456"]);
});
