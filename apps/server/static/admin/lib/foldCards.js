// A page of cards on a phone (1.0.56): each card is its title and one line on how it stands, and a tap on the title opens
// it, as a phone's own settings do; several may be open. Started by lib/columns.js, which lays the same cards in columns
// on a wide screen; no card asks for it, and wider screens never see it. A card opens by itself when it holds changes not
// saved (it then stays open), an error, or what a link or the browser's «Find in page» points at.
import { plural, tx } from "./i18n.js";
import { h } from "./ui.js";
import { onThisPage } from "./foldRows.js";

/** The width of admin.css's phone rules; a page being printed stays as drawn. */
const PHONE = "screen and (max-width:760px)";
const CARDS = ":scope>.card,:scope>.card-col>.card";
/** What of a card says that something is wrong, or waits for someone (a request, named as a group), the first kinds first. */
const TROUBLE = [".notice.error,.bad", ".notice.warn,.badge.warn,.warn,.notice[role=group],td .notice"];

const squeeze = (text) => text.replace(/\s+/g, " ").trim();
/** Whether a person would see `el` in its open card: not in a part the view hides, or in folded advanced settings. */
const seen = (el) => !el.closest('[hidden]:not([hidden="until-found"])') && !el.closest("details:not([open])");

/**
 * What a field says: its choice, its text, or the default an empty one shows, and for a figure or a switch its name too
 * (`named`); nothing for the others.
 */
function valueOf(el) {
  const label = el.labels?.[0]?.querySelector(".fm-check-text,.label-line>span:first-child") ?? el.labels?.[0];
  const name = () => squeeze(label?.textContent ?? "");
  if (el.matches("select")) return squeeze([...el.options].find((o) => o.selected)?.textContent ?? "");
  if (el.type === "radio") return el.checked ? name() : "";
  if (el.type === "checkbox") return name() && { named: `${name()}: ${el.checked ? tx("On") : tx("Off")}` };
  if (!/^(text|email|url|tel|number|textarea)$/.test(el.type)) return "";
  const value = el.value.trim() || (el.dataset.placeholder === "default" ? el.placeholder : "");
  return el.type === "number" && value ? { named: `${name()}: ${value}` } : value;
}

/** What a caution says before it says what to do about it («Kept forever: set a period» → «Kept forever»). */
const short = (text) => /^(.{16,}?)(?:\.\s+(?=\p{Lu})|[:;]\s)/u.exec(text)?.[1] ?? /^([^：；。]{4,})[：；。]./.exec(text)?.[1] ?? text;

/**
 * One line on how a card stands: what is wrong or waits in it, else its first two values (or the first with its name,
 * alone), else what its list holds: the first of them and how many more. Its parts: the second shows only where it has room.
 */
function stateOf(card) {
  for (const [i, kind] of TROUBLE.entries()) {
    const words = [...card.querySelectorAll(kind)].filter((el) => seen(el) && !el.closest(".card-state,.row-head")).map((el) => squeeze(el.getAttribute("aria-label") ?? el.textContent)).find(Boolean);
    if (words) return i ? { tone: "warn", parts: [short(words)] } : { tone: "bad", parts: [words] };
  }
  const values = [];
  for (const el of card.querySelectorAll("form :is(input,select,textarea)")) {
    if (values.length === 2) break;
    const value = !el.closest('[data-unsaved="ignore"]') && seen(el) ? valueOf(el) : "";
    if (value.named && !values.length) return { tone: "named", parts: [value.named] };
    if (value && !value.named && !values.includes(value)) values.push(value);
  }
  if (values.length) return { tone: "", parts: values.map((value, i) => (i ? ` · ${value}` : value)) };
  const names = [...card.querySelectorAll("tbody>tr>:first-child")].map((cell) => squeeze((cell.querySelector("strong,a") ?? cell).textContent)).filter(Boolean);
  const more = names.length - 1;
  return { tone: "list", parts: more > 0 ? [names[0], ` ${plural(more, tx("and 1 more"), tx("and {0} more", more))}`] : names };
}

/** The cards a person opened, by their title: a page drawn again (its language, a save) shows them open again. */
let opened;
/** What each folded card holds: its title's button, its line, the parts hidden while it is closed. */
const folded = new WeakMap();

const titleOf = (card) => card.querySelector(":scope>h2");
const dirty = (card) => !!card.querySelector("form[data-dirty]");
const isOpen = (card) => folded.get(card)?.head.getAttribute("aria-expanded") === "true";

function draw(card, open) {
  const parts = folded.get(card);
  const stuck = dirty(card);
  parts.head.setAttribute("aria-expanded", String(open));
  // With changes not saved it stays open: the button says it cannot close it, and shows no arrow.
  if (stuck) parts.head.setAttribute("aria-disabled", "true");
  else parts.head.removeAttribute("aria-disabled");
  card.classList.toggle("open", open);
  for (const el of card.children) {
    if (el === parts.title || el === parts.line) continue;
    // Closed, its words can still be found by the browser's «Find in page», which opens the card (beforematch).
    if (!open && !el.hidden) el.setAttribute("hidden", "until-found");
    else if (open && el.getAttribute("hidden") === "until-found") el.removeAttribute("hidden");
  }
  const { tone, parts: said } = open ? { tone: "", parts: [] } : stateOf(card);
  parts.line.hidden = !said.length;
  if (parts.line.textContent !== said.join("")) parts.line.replaceChildren(...said.map((text) => h("span", { text })));
  parts.line.className = `card-state${tone ? ` ${tone}` : ""}`;
  return card;
}

function fold(card) {
  const title = titleOf(card);
  if (!title || card.hidden) return;
  const name = squeeze(title.textContent);
  let open = folded.get(card)?.title === title ? isOpen(card) : opened.has(name);
  // A card drawn again by its view has a new title.
  if (folded.get(card)?.title !== title) {
    const line = h("p", { class: "card-state", id: `card-state-${++lines}`, dir: "auto" });
    const head = h("button", { class: "card-head", type: "button", "aria-describedby": line.id }, ...title.childNodes);
    title.append(head);
    title.after(line);
    folded.set(card, { title, head, line });
    card.classList.add("card-fold");
    head.addEventListener("click", () => {
      if (isOpen(card) && dirty(card)) return;
      show(card, !isOpen(card));
    });
  }
  // An error opens it once: the person may close it.
  for (const error of card.querySelectorAll(".notice.error")) {
    if (told.has(error) || !seen(error)) continue;
    told.add(error);
    open = true;
  }
  if (open || dirty(card)) opened.add(name);
  draw(card, open || dirty(card));
}
let lines = 0;
/** The errors that opened their card already. */
const told = new WeakSet();

/** Opens or closes a card as a person asks: its title stays where it is, what it opens fades in under it. */
function show(card, open = true) {
  opened[open ? "add" : "delete"](squeeze(titleOf(card).textContent));
  draw(card, open);
  if (!open || matchMedia("(prefers-reduced-motion:reduce)").matches) return;
  const { title, line } = folded.get(card);
  for (const el of card.children) if (el !== title && el !== line) el.animate?.({ opacity: [0, 1] }, { duration: 150, easing: "ease-out" });
}

/** Gives a card back as its view drew it. */
function unfold(card) {
  const parts = folded.get(card);
  if (!parts) return;
  draw(card, true);
  folded.delete(card);
  parts.head.replaceWith(...parts.head.childNodes);
  parts.line.remove();
  card.classList.remove("card-fold", "open");
}

/** Folds the cards of `content` while the window is a phone's. */
export function foldCards(content) {
  if (typeof MutationObserver !== "function") return;
  opened ??= onThisPage();
  const phone = matchMedia(PHONE);
  const watch = new MutationObserver((records) => {
    const cards = new Set();
    for (const { target } of records) {
      const card = target.closest(".card");
      if (card && content.contains(card)) cards.add(card);
      else for (const child of content.querySelectorAll(CARDS)) cards.add(child);
    }
    for (const card of cards) if (card.parentElement.matches(".card-col") || card.parentElement === content) fold(card);
    watch.takeRecords();
  });
  const apply = () => {
    if (!content.isConnected && made) return phone.removeEventListener("change", apply);
    const cards = content.querySelectorAll(CARDS);
    if (phone.matches) {
      for (const card of cards) fold(card);
      watch.observe(content, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-dirty", "hidden"] });
    } else {
      watch.disconnect();
      for (const card of cards) unfold(card);
    }
    made = true;
  };
  let made = false;
  phone.addEventListener("change", apply);
  /** What a link of the page, or the browser's search, points at is in a closed card: the card opens first. */
  const reach = (el) => {
    const card = el?.closest?.(".card-fold");
    if (card && !isOpen(card)) show(card);
  };
  content.addEventListener("beforematch", (e) => reach(e.target));
  content.addEventListener("click", (e) => {
    const link = e.target.closest?.('a[href^="#"]:not([href^="#/"])');
    if (link) reach(document.getElementById(link.getAttribute("href").slice(1)));
  });
  apply();
}
