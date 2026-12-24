// @vitest-environment happy-dom
/**
 * Console: a note among colleagues. What the server masked in it reads in words, as in a message, and the question before
 * it is deleted names it by its first words, on one line. Runs on happy-dom, in English.
 */
import { beforeAll, beforeEach, expect, it, vi } from "vitest";

// Not loaded here: it imports the browser's own /widget modules.
vi.mock("../static/admin/views/widgets.js", () => ({ widgets: () => {}, choice: () => null, disclosure: () => null, secretBox: () => null }));

let noteCard: (id: string, note: Record<string, unknown>, changed: () => void) => HTMLElement;

beforeAll(async () => {
  localStorage.setItem("m-ai-a-admin-lang", "en");
  ({ noteCard } = await import("../static/admin/views/inboxNotes.js"));
});
beforeEach(() => document.body.replaceChildren());

const card = (content: string) => {
  const el = noteCard("conv_1", { id: "n1", author: { id: "u1", name: "Ada" }, content, mentions: [], deletable: true, createdAt: "2026-12-20T10:02:00Z" }, () => {});
  document.body.append(el);
  return el;
};
/** The question's title after «Delete» is pressed. */
const asked = async (el: HTMLElement) => {
  el.querySelector("button")!.click();
  await new Promise((r) => setTimeout(r, 0));
  return document.querySelector("dialog h2")!.textContent;
};

it("says what is masked in words, in the note and in the question", async () => {
  const el = card("Call [phone]\nafter  ten.");
  expect(el.querySelector(".ib-internal-text")!.textContent).toBe("Call [phone number hidden]\nafter  ten.");
  expect(await asked(el)).toBe("Delete the note «Call [phone number hidden] after ten.»?");
});

it("names a long note by its first words, and one with a question of its own whole", async () => {
  expect(await asked(card("a".repeat(100)))).toBe(`Delete the note «${"a".repeat(80)}…»?`);
  document.body.replaceChildren();
  expect(await asked(card("Paid? Yes. Twice."))).toBe("Delete the note «Paid? Yes. Twice.»?");
});
