// An answer where only its first lines show (shell/AnswerText.tsx): its words, by the widget's own renderer, without its
// signs. How it is cut is measured in a browser: e2e/console-next-second-look.spec.js.
import { expect, it } from "vitest";
import { plainText } from "../../../packages/widget/src/markdown";
import { answerWords } from "../src/shell/AnswerText";

const words = (text: string) => answerWords(plainText, text);

it("an empty line between two paragraphs is not kept", () => {
  expect(words("One.\n\nTwo.")).toBe("One.\nTwo.");
});

it("a table is a line for each row, its cells apart by «·»", () => {
  expect(words("Prices [1]:\n\n| Paper | Price |\n|---|---|\n| Card | **22 €** |\n| Copy | 5 € |")).toBe("Prices:\nPaper · Price\nCard · 22 €\nCopy · 5 €");
});

it("links stay as their words, and a list, a quote, a heading and code lose their marks", () => {
  expect(words("## Papers\n\n- see [the page](https://www.example.org/a)\n* two\n  - three\n\n> four\n\n```\nfive\n```\n1. six")).toBe("Papers\nsee the page\ntwo\nthree\nfour\nfive\n1. six");
});

it("words that only look like marks stay", () => {
  expect(words("It is -5 °C, from 9-12, 2 * 3.")).toBe("It is -5 °C, from 9-12, 2 * 3.");
});
