// The filters above a list (1.0.56, admin.css «Filters above a list»). On a wide screen they share a row, and a filter
// says what it is by its first choice or its placeholder. On a phone its name stands over it, and the field is as wide
// as the list below. A page marks its row «filters» and names each filter here; nothing else is its own.
import { tx } from "./i18n.js";
import { currentPage, fmtNumber, h, whenShown } from "./ui.js";

/**
 * A filter with its name, for a row marked `filters`. `short`: its placeholder shows whole on a phone, so the name comes
 * over it only where very large text would cut it.
 */
export function filterField(name, control, { short = false } = {}) {
  control.setAttribute("aria-label", name);
  return h("label", { class: short ? "filter filter-short" : "filter" }, h("span", { class: "filter-name", text: name }), control);
}

/**
 * The address of `page` with `change` in its filters, on top of the address now: that is ahead of the page on screen while
 * the next one is read. `drawn`: every filter with its value here, for when the address is already another page's.
 */
export function filterAddress(page, drawn, change) {
  const now = currentPage() === page ? new URLSearchParams(location.hash.split("?")[1] ?? "") : null;
  const p = new URLSearchParams();
  for (const [k, here] of Object.entries(drawn)) {
    const v = change[k] ?? (now ? now.get(k) : here);
    if (v) p.set(k, v);
  }
  return `#/${page}${p.size ? `?${p}` : ""}`;
}

/** Android's keyboards write every word of every language as an input method does, up to the space after it. */
const WORDS = /Android/.test(navigator.userAgent);
/** The search where an input method puts characters together. */
let composing = null;
/** It does so now: a list read meanwhile is drawn once they are there (admin.js). */
export const composes = () => !!composing && document.activeElement === composing;

/**
 * A search that draws its list again: `soon` as something is typed, `now` at Enter. Not while an input method puts characters
 * together (Chinese, say): a list drawn again would break them off, so what waits is called off (`stop`) until they are there.
 */
export function onTyped(search, { soon, now, stop }) {
  search.addEventListener("input", (e) => (e.isComposing && !WORDS) || soon());
  if (!WORDS) search.addEventListener("compositionstart", () => (stop(), (composing = search)));
  search.addEventListener("compositionend", () => ((composing = null), soon()));
  // 229: the Enter that ends the characters, where the browser no longer counts it as theirs.
  search.addEventListener("keydown", (e) => e.key === "Enter" && !e.isComposing && e.keyCode !== 229 && now());
}

/** A panel of filters whose choice opens the page again: it is as it was there too, with the focus where it was. */
let chosen = null;
let panels = 0;
/** Another page meanwhile (the phone's Back): the panel is closed when the first one opens again. */
const elsewhere = () => {
  if (chosen && chosen.page !== currentPage()) chosen = null;
};

/**
 * «Filters», one control on every page (1.0.58): the button says how many are on, and opens the panel over the list, which
 * does not move; a press elsewhere, Escape or the keyboard leaving it closes it. The Inbox has it on every screen (its
 * panel is `hidden`); on the other pages the panel is part of the row on a wide screen, and a phone has the button
 * (admin.css .filter-panel).
 *
 * `page`: the panel's name where a choice in it opens the page again; `count`: how many filters are on; `open`: open from
 * the start; `onShow(open)`: told of every change. `listen()` once the panel is in its page; `stays()` when a choice
 * changed the list where it is, so no page is drawn again; `cleared()` before the page is drawn again without filters: the
 * focus goes to the first one, as the button pressed goes with them.
 */
export function filterPanel(panel, { page = null, count = 0, open = false, onShow = null, cls = "" } = {}) {
  const inRow = panel.matches(".filter-panel");
  const isOpen = () => (inRow ? panel.classList.contains("open") : !panel.hidden);
  panel.id ||= `filters-${++panels}`;
  const button = h("button", { class: `btn ghost ${cls || "filters-btn"}`, type: "button", "aria-controls": panel.id });
  button.onclick = (e) => {
    chosen = null;
    show(!isOpen());
    // Opened with the keyboard, its first field is next: on some pages the panel does not come right after the button.
    if (inRow && isOpen() && !e.detail) fields()[0]?.focus({ preventScroll: true });
  };
  const setCount = (n) => {
    button.textContent = n ? tx("Filters ({0})", fmtNumber(n)) : tx("Filters");
    button.classList.toggle("on", n > 0);
  };
  const show = (on) => {
    if (inRow) panel.classList.toggle("open", on);
    else panel.hidden = !on;
    button.setAttribute("aria-expanded", String(on));
    onShow?.(on);
  };
  // A press that begins in the panel (a name selected with the mouse) is no click outside it, wherever it ends.
  let pressedIn = false;
  // Whether the focus is being moved by Tab: a press anywhere ends that.
  let tabbed = false;
  const pressFrom = (e) => ((tabbed = false), (pressedIn = panel.contains(e.target)));
  const outside = (e) => {
    if (!panel.isConnected) {
      document.removeEventListener("click", outside, true);
      document.removeEventListener("mousedown", pressFrom, true);
      return document.removeEventListener("keydown", outside);
    }
    if (!isOpen() || panel.closest(".pending")) return;
    // A press in another window than the panel's is not one beside the panel.
    const own = panel.closest("dialog");
    if ((e.target.closest?.("dialog") ?? null) !== own) return;
    if (e.type === "click" ? panel.contains(e.target) || button.contains(e.target) || (e.detail && pressedIn) : e.key !== "Escape" || e.defaultPrevented) return;
    const inside = panel.contains(document.activeElement);
    chosen = null;
    show(false);
    // Over the list (a phone), the tap that closes the panel opens nothing under the finger. The console's own menu, a page's
    // title line and the keyboard are left alone.
    if (e.type === "click" && e.detail && matchMedia("(max-width:600px)").matches && (own ?? panel.closest(".page"))?.contains(e.target) && !e.target.closest(".page-head,dialog>.top")) {
      e.preventDefault();
      e.stopPropagation();
    }
    // This Escape closes the panel, the next one its window.
    if (own && e.type === "keydown") e.preventDefault();
    if (inside && e.type === "keydown") button.focus({ preventScroll: true });
  };
  setCount(count);
  button.setAttribute("aria-expanded", String(isOpen()));
  if (open !== isOpen()) show(open);
  const fields = () => [...panel.querySelectorAll("select,input")];
  // Tab past the panel closes it: left open, it would hide the rows that have the focus. Only the keyboard's own move: a
  // choice that draws the page again, and a list or a date picker of the browser, take the focus to no other element. A
  // window that opens over the panel takes it too, and the panel stays.
  const leave = (e) => {
    const to = e.relatedTarget;
    if (tabbed && to && isOpen() && !panel.contains(to) && to !== button && to.closest("dialog") === panel.closest("dialog")) {
      chosen = null;
      show(false);
    }
  };
  for (const el of [panel, button]) {
    el.addEventListener("keydown", (e) => (tabbed = e.key === "Tab"));
    el.addEventListener("focusout", leave);
  }
  const choose = (field) => {
    chosen = { page, field, open: isOpen(), at: Date.now() };
    addEventListener("hashchange", elsewhere);
  };
  if (page) panel.addEventListener("change", (e) => isOpen() && choose(fields().indexOf(e.target)), true);
  return {
    button,
    show,
    setCount,
    stays: () => (chosen = null),
    cleared: () => choose(0),
    listen: () => {
      document.addEventListener("click", outside, true);
      document.addEventListener("mousedown", pressFrom, true);
      document.addEventListener("keydown", outside);
      const back = page && chosen?.page === page && Date.now() - chosen.at < 10_000 ? chosen : null;
      if (!back) return;
      if (back.open) show(true);
      whenShown(panel, () => {
        if (chosen !== back) return;
        chosen = null;
        if (!document.activeElement || document.activeElement === document.body) fields()[back.field]?.focus({ preventScroll: true });
      });
    },
  };
}

/**
 * What a page is for, at the end of its title's line (1.0.60, admin.css .head-acts): a search in its list (an element of
 * class `head-search`: on a phone under the title, as wide as the page), the period, «Export», the main button last. The
 * content begins right under the title, and every page has them at one place. On a phone they go to a line of their own
 * where they do not fit. Gives "" for the place in the page where a row of them stood.
 */
export function titleActions(main, ...els) {
  const head = main.closest(".page")?.querySelector(".page-head");
  const list = els.flat().filter(Boolean);
  // A page may draw itself again under the same title: an element handed in again is not moved, so a search keeps the
  // cursor and its words.
  let row = head?.querySelector(".head-acts");
  if (!list.length) row?.remove();
  else if (head) {
    if (!row) head.append((row = h("div", { class: "head-acts" })));
    list.forEach((el, i) => row.children[i] !== el && row.insertBefore(el, row.children[i] ?? null));
    while (row.children.length > list.length) row.lastElementChild.remove();
  }
  return "";
}
