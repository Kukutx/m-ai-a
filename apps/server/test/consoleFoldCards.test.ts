// @vitest-environment happy-dom
/**
 * A page of cards on a phone (1.0.56, static/admin/lib/foldCards.js): what a closed card says, what opens it (its title,
 * a change not saved, an error, a link, the browser's search), a card drawn again by its view, and the cards given back as
 * they were on a wider screen. Built with the console's own helpers, in English; the layout is proven in a browser
 * (e2e/settings-phone.spec.js).
 */
import { beforeAll, beforeEach, expect, it } from "vitest";

let ui: any;
let form: any;
let foldCards: (content: HTMLElement) => void;
let content: HTMLElement;
let pages = 0;
const turn = () => new Promise((r) => setTimeout(r, 15));

/** The browser window `width` px wide (happy-dom tells matchMedia's listeners on `resize`). */
async function wide(width: number) {
  window.dispatchEvent(new Event("resize"));
  (window as any).happyDOM.setViewport({ width, height: 844 });
  window.dispatchEvent(new Event("resize"));
  await turn();
}

beforeAll(async () => {
  localStorage.setItem("m-ai-a-admin-lang", "en");
  ui = await import("../static/admin/lib/ui.js");
  form = await import("../static/admin/lib/form.js");
  ({ foldCards } = await import("../static/admin/lib/foldCards.js"));
});
beforeEach(async () => {
  await wide(390);
  page();
});

/** A page with an address of its own, or the same one (`again`) drawn again. */
function page(again = false) {
  if (!again) location.hash = `#/cards-${++pages}`;
  window.dispatchEvent(new Event("hashchange"));
  content = ui.h("div", { class: "content" });
  document.body.replaceChildren(ui.h("section", { class: "page" }, content));
}
const card = (title: string, ...kids: any[]) => ui.h("div", { class: "card" }, ui.h("h2", { text: title }), ...kids);
const input = (props: Record<string, unknown>) => ui.h("input", props);
async function draw(...cards: HTMLElement[]) {
  content.append(...cards);
  foldCards(content);
  await turn();
  return cards;
}
const head = (c: Element) => c.querySelector<HTMLButtonElement>("h2>.card-head")!;
const line = (c: Element) => c.querySelector<HTMLElement>(".card-state")!;
const isOpen = (c: Element) => head(c).getAttribute("aria-expanded") === "true";
const hidden = (c: Element) => [...c.children].filter((x) => x.getAttribute("hidden") === "until-found").length;

it("says of a closed card its title and its first two values (one that needs its name, alone), or what its list holds, and nothing when it has none", async () => {
  const [data, look, keys, erase] = await draw(
    card(
      "Data and usage",
      ui.h(
        "form",
        {},
        form.field("Delete after (days)", input({ type: "number", value: 90 }), "A hint.", "Details."),
        form.check(input({ type: "checkbox", checked: false }), "Weekly digest", "Every week.", "Details."),
        form.field("Name", input({ value: "left out: a third" })),
      ),
    ),
    card(
      "Console look",
      ui.h(
        "form",
        {},
        form.field("Name", input({ value: "", placeholder: "Example", "data-placeholder": "default" })),
        form.field("Subtitle", input({ value: "", placeholder: "for example, a town" })),
        form.field("Colour", input({ type: "color", value: "#112233" })),
        form.field("Test address", input({ type: "email", value: "a@example.com", "data-unsaved": "ignore" })),
        form.field("Kind", ui.h("select", {}, ui.h("option", { text: "Company" }), ui.h("option", { text: "Administration", selected: true }))),
      ),
    ),
    card("Keys", ui.h("table", {}, ui.h("tbody", {}, ["One", "Two", "Three"].map((k) => ui.h("tr", {}, ui.h("td", {}, ui.h("strong", { text: k }), ui.h("div", { text: "abc…" }))))))),
    card("Erase", ui.h("form", {}, form.field("Id", input({ value: "" })), ui.h("button", { type: "submit", text: "Erase" }))),
  );
  expect([data!, look!, keys!, erase!].map(isOpen)).toEqual([false, false, false, false]);
  expect(line(data!).textContent).toBe("Delete after (days): 90");
  expect(line(look!).textContent).toBe("Example · Administration");
  expect(line(keys!).textContent).toBe("One and 2 more");
  expect(line(erase!).hidden).toBe(true);
  // The heading keeps its name; the line is the button's description; the rest can be found by the browser's search.
  expect(data!.querySelector("h2")!.textContent).toBe("Data and usage");
  expect(document.getElementById(head(data!).getAttribute("aria-describedby")!)).toBe(line(data!));
  expect(hidden(data!)).toBe(1);
});

it("says first what is wrong, then what waits, and not what the view hides", async () => {
  const [wrong, waits, asked, ...rest] = await draw(
    card("A", ui.h("p", { class: "notice warn", text: "Kept forever." }), ui.h("p", { class: "small bad", text: "The service did not answer. The last answer is from Monday." })),
    card("B", ui.h("form", {}, ui.h("p", { class: "notice warn", text: "Kept forever." }), form.field("Name", input({ value: "Example" })))),
    card("R", ui.h("form", {}, form.field("Name", input({ value: "Example" }))), ui.h("div", { class: "notice", role: "group", "aria-label": "Request from Anna" }, "Anna asks for two hours.")),
    // Closed, a caution says what it is about; what to do about it is in the card. A time and «no. 3» do not end it.
    ...["Conversations are kept forever: set a retention period.", "Asks for 2 more hours. Reason: one more test.", "Open until 18:30 for article no. 3 only.", "对话会永久保留：请设置保留期。"].map((text, i) => card(`W${i}`, ui.h("p", { class: "notice warn", text }))),
    card("C", ui.h("form", {}, ui.h("p", { class: "notice", text: "Set by the operator." }), ui.h("p", { class: "notice warn", hidden: true, text: "Kept forever." }), form.field("Name", input({ value: "Example" })))),
  );
  expect([line(wrong!).className, line(wrong!).textContent]).toEqual(["card-state bad", "The service did not answer. The last answer is from Monday."]);
  expect([line(waits!).className, line(waits!).textContent]).toEqual(["card-state warn", "Kept forever."]);
  expect([line(asked!).className, line(asked!).textContent]).toEqual(["card-state warn", "Request from Anna"]);
  expect(rest.slice(0, 4).map((c) => line(c).textContent)).toEqual(["Conversations are kept forever", "Asks for 2 more hours", "Open until 18:30 for article no. 3 only.", "对话会永久保留"]);
  const fine = rest[4]!;
  expect([line(fine).className, line(fine).textContent]).toEqual(["card-state", "Example"]);
});

it("opens with its title, several at once, and says the values as they are once closed", async () => {
  const [a, b] = await draw(card("A", ui.h("form", {}, form.field("Name", input({ value: "Before" })))), card("B", ui.h("p", { text: "Words." }), ui.h("p", { hidden: true, text: "Hidden by the view." })));
  head(a!).click();
  head(b!).click();
  expect([isOpen(a!), isOpen(b!), hidden(a!), hidden(b!)]).toEqual([true, true, 0, 0]);
  expect(line(a!).hidden).toBe(true);
  expect(b!.lastElementChild!.getAttribute("hidden")).toBe("");
  a!.querySelector("input")!.value = "After";
  head(a!).click();
  expect([isOpen(a!), isOpen(b!), hidden(a!), line(a!).textContent]).toEqual([false, true, 1, "After"]);
});

it("stays open with changes not saved, and after the save until it is closed", async () => {
  const el = ui.h("form", {}, form.field("Name", input({ value: "Before" })));
  const saved = ui.guardUnsaved(el);
  const [a] = await draw(card("A", el));
  const field = el.querySelector("input");
  field.value = "After";
  field.dispatchEvent(new Event("input", { bubbles: true }));
  await turn();
  expect([isOpen(a!), head(a!).getAttribute("aria-disabled")]).toEqual([true, "true"]);
  head(a!).click();
  expect(isOpen(a!)).toBe(true);
  saved();
  await turn();
  expect([isOpen(a!), head(a!).getAttribute("aria-disabled")]).toEqual([true, null]);
  // Its view draws it again with what was saved: still open.
  a!.replaceChildren(ui.h("h2", { text: "A" }), ui.h("p", { text: "After" }));
  await turn();
  expect(isOpen(a!)).toBe(true);
  head(a!).click();
  expect(isOpen(a!)).toBe(false);
});

it("opens for an error once, for the browser's search and for a link to something in it", async () => {
  const [a, b, c] = await draw(card("A", ui.h("div")), card("B", ui.h("p", { id: "part-b", text: "Words." })), card("C", ui.h("p", { id: "part-c", text: "Words." })));
  a!.lastElementChild!.append(ui.h("div", { class: "notice error", text: "Not read." }));
  await turn();
  expect([isOpen(a!), isOpen(b!), isOpen(c!)]).toEqual([true, false, false]);
  head(a!).click();
  a!.lastElementChild!.append(ui.h("p", { text: "More." }));
  await turn();
  expect([isOpen(a!), line(a!).textContent]).toEqual([false, "Not read."]);
  b!.querySelector("p")!.dispatchEvent(new Event("beforematch", { bubbles: true }));
  expect(isOpen(b!)).toBe(true);
  const link = ui.h("a", { href: "#part-c", text: "See it" });
  content.append(link);
  link.click();
  expect(isOpen(c!)).toBe(true);
});

it("folds a card its view shows or draws again later, open again if it was", async () => {
  const late = card("A", ui.h("p", { text: "Words." }));
  late.hidden = true;
  await draw(late);
  expect(late.querySelector(".card-head")).toBeNull();
  late.hidden = false;
  await turn();
  expect(isOpen(late)).toBe(false);
  head(late).click();
  late.replaceChildren(ui.h("h2", { text: "A" }), ui.h("p", { text: "Other words." }));
  await turn();
  expect([isOpen(late), hidden(late), late.querySelectorAll(".card-state").length]).toEqual([true, 0, 1]);
  // The page drawn again (its language, a save): the same. Another page: closed.
  page(true);
  const [again] = await draw(card("A", ui.h("p", { text: "Words." })));
  expect(isOpen(again!)).toBe(true);
  page();
  const [other] = await draw(card("A", ui.h("p", { text: "Words." })));
  expect(isOpen(other!)).toBe(false);
});

it("gives the cards back as they were on a wider screen, and folds them again", async () => {
  const drawn = () => card("A", ui.h("p", { text: "Words." }), ui.h("p", { hidden: true, text: "Hidden by the view." }));
  const [a] = await draw(drawn());
  expect(a!.outerHTML).not.toBe(drawn().outerHTML);
  await wide(1366);
  expect(a!.outerHTML).toBe(drawn().outerHTML);
  await wide(390);
  expect([isOpen(a!), hidden(a!)]).toEqual([false, 1]);
});
