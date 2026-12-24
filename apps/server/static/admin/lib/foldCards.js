// A page of cards on a phone (1.0.56): each card is its title and one line on how it stands, and a tap on the title opens
// it, as a phone's own settings do; several may be open. A page starts it for all its cards; no card asks for it, and
// wider screens never see it. A card opens by itself when something in it waits
// for this person (its view marks that with `data-waits`: a request, a link about to go), when it holds changes not saved
// (it then stays open), an error, or what a link or the browser's «Find in page» points at.
import { plural, tx } from "./i18n.js";
import { h } from "./ui.js";
import { toast } from "./saving.js";
import { onThisPage } from "./foldRows.js";

/** The width of admin.css's phone rules; a page being printed stays as drawn. */
const PHONE = "screen and (max-width:760px)";
const CARDS = ":scope>.card,:scope>.card-col>.card";
/** What of a card says that something is wrong, or waits for this person, or is to be known; the first kinds first. */
const TROUBLE = [".notice.error,.bad", "[data-waits]", ".notice.warn,.badge.warn,.warn,.notice[role=status]"];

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
  // A choice with its explanation («Soft: rounded, light shadows») is said by its name.
  if (el.matches("select")) return squeeze([...el.options].find((o) => o.selected)?.textContent ?? "").replace(/[:：]\s.*$/u, "");
  if (el.type === "radio") return el.checked ? name() : "";
  if (el.type === "checkbox") return name() && { named: `${name()}: ${el.checked ? tx("On") : tx("Off")}` };
  if (!/^(text|email|url|tel|number|textarea)$/.test(el.type)) return "";
  const value = el.value.trim() || (el.dataset.placeholder === "default" ? el.placeholder : "");
  return el.type === "number" && value ? { named: `${name()}: ${value}` } : value;
}

/** What a caution says before it says what to do about it («Kept forever: set a period» → «Kept forever»). */
const short = (text) => /^(.{16,}?)(?:\.\s+(?=\p{Lu})|[:;]\s)/u.exec(text)?.[1] ?? /^([^：；。]{4,})[：；。]./.exec(text)?.[1] ?? text;

/**
 * One line on how a card stands: what is wrong or waits in it, else what its view says of it (`data-state-line`), else its
 * first two values (or the first with its name, alone), else what its list holds: the first of them and how many more. Its parts: the second shows only where it has room.
 */
function stateOf(card) {
  for (const [i, kind] of TROUBLE.entries()) {
    const words = [...card.querySelectorAll(kind)].filter((el) => seen(el) && !el.closest(".card-state,.row-head")).map((el) => el.dataset.waits || (i ? short(squeeze(el.textContent)) : squeeze(el.textContent))).find(Boolean);
    if (words) return { tone: i ? "warn" : "bad", parts: [words] };
  }
  const own = card.querySelector("[data-state-line]")?.dataset.stateLine;
  if (own) return { tone: "named", parts: [own] };
  const values = [];
  for (const el of card.querySelectorAll("form :is(input,select,textarea)")) {
    if (values.length === 2) break;
    const value = !el.closest('[data-unsaved="ignore"]') && seen(el) ? valueOf(el) : "";
    if (value.named && !values.length) return { tone: "named", parts: [value.named] };
    if (value && !value.named && !values.includes(value)) values.push(value);
  }
  // What the server's operator sets is shown as text (lib/readout.js): said as its form says it.
  for (const pair of values.length ? [] : card.querySelectorAll(".readout>div")) {
    const [name, value] = [...pair.children].map((el) => squeeze(el.textContent));
    if (!values.length && [tx("Yes"), tx("No")].includes(value)) return { tone: "named", parts: [`${name}: ${value}`] };
    if (value && values.length < 2 && !values.includes(value)) values.push(value);
  }
  if (values.length) return { tone: "", parts: values.map((value, i) => (i ? ` · ${value}` : value)) };
  const names = [...card.querySelectorAll("tbody>tr>:first-child")].map((cell) => squeeze((cell.querySelector("strong,a") ?? cell).textContent)).filter(Boolean);
  const more = names.length - 1;
  return { tone: "list", parts: more > 0 ? [names[0], ` ${plural(more, tx("and 1 more"), tx("and {0} more", more))}`] : names };
}

/** The cards a person opened, and what waited in the ones that opened by themselves: a page drawn again keeps both. */
let opened;
/** Of the console just loaded at this address (a link in an e-mail): what waits here is to be in view. */
let arrived = true;
if (typeof addEventListener === "function") addEventListener("hashchange", () => (arrived = false), { once: true });
/** What each folded card holds: its title's button, its line, the parts hidden while it is closed. */
const folded = new WeakMap();

const titleOf = (card) => card.querySelector(":scope>h2");
/** What a card is, whatever the language its title is in. */
const keyOf = (card) => card.id || [...card.classList].filter((c) => !/^(card|card-fold|open)$/.test(c)).join(" ") || squeeze(titleOf(card).textContent);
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
  const key = keyOf(card);
  let open = folded.get(card)?.title === title ? isOpen(card) : opened.has(key);
  // A card drawn again by its view has a new title.
  if (folded.get(card)?.title !== title) {
    const line = h("p", { class: "card-state", id: `card-state-${++lines}`, dir: "auto" });
    const head = h("button", { class: "card-head", type: "button", "aria-describedby": line.id }, ...title.childNodes);
    title.append(head);
    title.after(line);
    folded.set(card, { title, head, line });
    card.classList.add("card-fold");
    head.addEventListener("click", () => {
      if (isOpen(card) && dirty(card)) toast(tx("This card stays open until its changes are saved."), { tone: "info" });
      else show(card, !isOpen(card));
    });
  }
  // An error opens it once: the person may close it.
  for (const error of card.querySelectorAll(".notice.error")) {
    if (told.has(error) || !seen(error)) continue;
    told.add(error);
    open = true;
  }
  // So does each thing that waits, until the person goes to another page.
  let waits = false;
  for (const el of card.querySelectorAll("[data-waits]")) {
    const what = `${key}\n${el.dataset.waits || squeeze(el.textContent)}`;
    if (opened.has(what) || !seen(el)) continue;
    opened.add(what);
    waits = open = true;
  }
  if (open || dirty(card)) opened.add(key);
  draw(card, open || dirty(card));
  return waits;
}
let lines = 0;
/** The errors that opened their card already. */
const told = new WeakSet();

/** Opens or closes a card as a person asks: its title stays where it is, what it opens fades in under it. */
function show(card, open = true, fades = true) {
  opened[open ? "add" : "delete"](keyOf(card));
  draw(card, open);
  if (!open || !fades || matchMedia("(prefers-reduced-motion:reduce)").matches) return;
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
  const all = () => [...content.querySelectorAll(CARDS)];
  // The first card in which something waits, in view when the console was just opened here; not once the person moves.
  let still = arrived;
  for (const type of ["hashchange", "pointerdown", "wheel", "touchmove", "keydown"]) addEventListener(type, () => (still = false), { capture: true, passive: true, once: true });
  const bring = () => {
    if (!still || !content.isConnected) return;
    // The page is still being drawn, out of sight.
    if (!content.getClientRects().length) return requestAnimationFrame(bring);
    const card = all().find((c) => isOpen(c) && c.querySelector("[data-waits]"));
    if (!card) return;
    const { top, bottom } = card.getBoundingClientRect();
    if (top < 0 || bottom > innerHeight) card.scrollIntoView({ block: "start", behavior: "instant" });
  };
  /** Folds some cards; those in which something waits come into view. */
  const foldAll = (cards) => {
    if ([...cards].map(fold).some(Boolean)) requestAnimationFrame(bring);
  };
  const watch = new MutationObserver((records) => {
    const cards = new Set();
    for (const { target } of records) {
      const card = target.closest(".card");
      if (card && content.contains(card)) cards.add(card);
      else for (const child of all()) cards.add(child);
    }
    foldAll([...cards].filter((card) => card.parentElement?.matches(".card-col") || card.parentElement === content));
    watch.takeRecords();
  });
  /** The card a person has before them once they scrolled: the one that fills most of the window. */
  let before = null;
  const look = () => {
    if (!content.isConnected && made) return removeEventListener("scroll", look);
    const part = (card) => {
      const { top, bottom } = card.getBoundingClientRect();
      return Math.min(bottom, innerHeight) - Math.max(top, 0);
    };
    before = scrollY < 24 ? null : all().reduce((most, card) => (part(card) > (most ? part(most) : 0) ? card : most), null);
  };
  const turn = () => {
    if (!content.isConnected && made) return phone.removeEventListener("change", turn);
    // The phone turned: the card with the focus, else the one before the person, is open after it, and still before them.
    const at = document.activeElement;
    const card = at?.closest?.(".card") ?? before;
    const mine = card && content.contains(card) ? card : null;
    const onHead = at?.matches?.(".card-head") || (mine && at === titleOf(mine));
    apply();
    if (!mine) return;
    if (phone.matches && folded.has(mine) && !onHead) show(mine, true, false);
    if (onHead) {
      const next = folded.get(mine)?.head ?? titleOf(mine);
      if (!next.matches("button")) {
        next.tabIndex = -1;
        next.addEventListener("blur", () => next.removeAttribute("tabindex"), { once: true });
      }
      next.focus({ preventScroll: true });
    } else if (mine.contains(at) && document.activeElement !== at) at.focus({ preventScroll: true });
    (mine.contains(document.activeElement) ? document.activeElement : mine).scrollIntoView?.({ block: mine.contains(document.activeElement) ? "nearest" : "start", behavior: "instant" });
    before = mine;
  };
  const apply = () => {
    const cards = all();
    if (phone.matches) {
      foldAll(cards);
      watch.observe(content, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-dirty", "hidden"] });
    } else {
      watch.disconnect();
      for (const card of cards) unfold(card);
    }
    made = true;
  };
  let made = false;
  phone.addEventListener("change", turn);
  addEventListener("scroll", look, { passive: true });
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
