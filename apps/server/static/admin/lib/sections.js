// A long settings form in categories, as mature consoles show them (Intercom's Messenger settings, Stripe's settings):
// a list of categories beside one category at a time, an optional live preview, one Save for the whole form.
import { tx } from "./i18n.js";
import { trackSave } from "./saving.js";
import { clearOfFooter, h, placeMenu } from "./ui.js";

let sectionIds = 0;

/**
 * The categories of a form: vertical tabs (WAI-ARIA tabs pattern: one tab stop, arrow keys, Home and End) and a panel
 * per category with its title and a one-line description. Every control stays in the form (hidden panels too), so one
 * Save sends them all; a value the browser or the server refuses brings its category on screen (`reveal`). A category
 * with a change not saved yet, or with a refused value, says so beside its name. Help texts under fields show one
 * line; the rest opens with the «?» after it or when the field has the focus. On a phone the tabs are a menu under one
 * button at the top, which says the category shown and any mark of the others.
 *
 * items: [{ key, label, intro, content, hidden }] (`hidden`: a category not offered, e.g. the code of a widget not
 * created yet); `aside`: shown beside the panels on a wide screen; on a medium one it opens over them with a button
 * named `asideLabel`, so the form keeps its width; on a phone it follows the panels. `start`: the key shown first (a
 * link to a category), else the first.
 */
export function sections({ items, aside = null, asideLabel = tx("Preview"), start = null, label = tx("Settings categories") }) {
  const id = `sf-${++sectionIds}`;
  const list = h("div", { class: "sf-nav", role: "tablist", "aria-orientation": "vertical", "aria-label": label });
  // A phone's menu button: the category shown with its own mark, then what is not saved, or to correct, in another one, in
  // words: a dot alone there read as the mark of the category on screen, a name alone as a second choice (1.0.58).
  const pickName = h("span", { class: "sf-pick-name" });
  const pickMark = h("span", { class: "sf-mark", "aria-hidden": "true" });
  const pickOthers = h("span", { class: "sf-pick-others", "aria-hidden": "true" });
  const pickSaid = h("span", { class: "sr-only" });
  const pick = h("button", { type: "button", class: "sf-pick", title: label, "aria-expanded": "false" }, pickName, pickMark, pickOthers, pickSaid);
  const main = h("div", { class: "sf-main" });
  const pages = [];
  for (const item of items) {
    if (item.hidden) continue;
    const mark = h("span", { class: "sf-mark", "aria-hidden": "true" });
    const said = h("span", { class: "sr-only" });
    const tab = h("button", { type: "button", role: "tab", class: "sf-tab", id: `${id}-tab-${item.key}`, "aria-controls": `${id}-panel-${item.key}`, "data-section": item.key }, h("span", { class: "sf-tab-name", text: item.label }), mark, said);
    const panel = h(
      "section",
      // `fullHelp`: the help texts stay whole (choices whose consequences must be read, as the privacy ones).
      { role: "tabpanel", class: "sf-panel", id: `${id}-panel-${item.key}`, "aria-labelledby": tab.id, tabindex: "-1", hidden: true, "data-section": item.key, ...(item.fullHelp ? { "data-full-help": "" } : {}) },
      h("header", { class: "sf-head" }, h("h3", { text: item.label }), item.intro ? h("p", { class: "muted", text: item.intro }) : null),
      h("div", { class: "sf-body" }, item.content),
    );
    const page = { key: item.key, label: item.label, tab, panel, mark, said, onShow: item.onShow, shown: false };
    tab.addEventListener("click", () => select(page));
    list.append(tab);
    main.append(panel);
    pages.push(page);
  }

  function select(page, focus = false) {
    for (const p of pages) {
      const on = p === page;
      p.tab.setAttribute("aria-selected", String(on));
      p.tab.tabIndex = on ? 0 : -1;
      p.panel.hidden = !on;
    }
    pickName.textContent = page.label;
    refreshMarks();
    main.scrollTop = 0;
    if (!page.shown) {
      page.shown = true;
      page.onShow?.();
    }
    if (!page.panel.hasAttribute("data-full-help")) shortHelp(page.panel);
    if (focus) (pick.isConnected && !list.matches(":popover-open") ? pick : page.tab).focus();
  }

  // Arrow keys, Home and End move between the categories.
  list.addEventListener("keydown", (e) => {
    const at = pages.findIndex((p) => p.tab === document.activeElement);
    if (at < 0) return;
    const to = { ArrowDown: at + 1, ArrowRight: at + 1, ArrowUp: at - 1, ArrowLeft: at - 1, Home: 0, End: pages.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    select(pages[(to + pages.length) % pages.length], true);
  });

  // A value the browser refuses in a hidden category: that category is shown, so the browser can point at it (only the
  // first of one check counts: the browser points at the first).
  let checking = false;
  main.addEventListener(
    "invalid",
    (e) => {
      if (checking) return;
      checking = true;
      setTimeout(() => (checking = false));
      const page = pages.find((p) => p.panel.contains(e.target));
      if (page?.panel.hidden) select(page);
      unfold(e.target);
    },
    true,
  );

  /** Marks beside the names: a change not saved yet (•), a refused value (!). */
  function refreshMarks() {
    const all = { bad: [], changed: [] };
    for (const p of pages) {
      const bad = !!p.panel.querySelector('[aria-invalid="true"]');
      const changed = p.panel.dataset.changed === "1";
      p.mark.textContent = bad ? "!" : changed ? "•" : "";
      p.mark.className = `sf-mark${bad ? " bad" : changed ? " changed" : ""}`;
      p.said.textContent = bad ? `, ${tx("has a value to correct")}` : changed ? `, ${tx("changed, not saved yet")}` : "";
      if (bad || changed) all[bad ? "bad" : "changed"].push(p.label);
    }
    const sign = { bad: "!", changed: "•" };
    const own = ["bad", "changed"].find((k) => all[k].includes(pickName.textContent)) ?? "";
    pickMark.textContent = sign[own] ?? "";
    pickMark.className = `sf-mark ${own}`.trim();
    // The worst of the others: the first name it is about and how many more.
    const others = { bad: all.bad.filter((x) => x !== pickName.textContent), changed: all.changed.filter((x) => x !== pickName.textContent) };
    const worst = others.bad.length ? "bad" : "changed";
    const [first, ...more] = others[worst];
    pickOthers.replaceChildren(
      ...(first ? [h("span", { class: `sf-pick-other ${worst}`, text: worst === "bad" ? tx("To correct: {0}", first) : tx("Not saved: {0}", first) }), more.length ? h("span", { text: `+${more.length}` }) : ""] : []),
    );
    // The category shown is not named twice: «Knowledge, changed, not saved yet».
    pickSaid.textContent = [
      [all.bad, tx("has a value to correct")],
      [all.changed, tx("changed, not saved yet")],
    ]
      .map(([names, state]) => (names.length ? (names.join() === pickName.textContent ? `, ${state}` : `. ${names.join(", ")}: ${state}`) : ""))
      .join("");
  }
  const changed = (e) => {
    const page = pages.find((p) => p.panel.contains(e.target));
    if (!page) return;
    page.panel.dataset.changed = "1";
    refreshMarks();
  };
  main.addEventListener("input", changed);
  main.addEventListener("change", changed);
  // Marks set or cleared by markField (an attribute change), and the ones cleared by typing.
  new MutationObserver(refreshMarks).observe(main, { attributes: true, attributeFilter: ["aria-invalid"], subtree: true });

  const first = pages.find((p) => p.key === start) ?? pages[0];
  if (first) select(first);

  // The categories' column (on a phone, the bar with their menu) carries the background; the list in it scrolls.
  let side = h("div", { class: "sf-side" }, list);
  let drawer = null;
  if (aside) {
    // Medium screens: the preview over the right of the form, opened and closed by the person.
    const asideId = `${id}-aside`;
    const peek = h("button", { type: "button", class: "btn sf-peek", "aria-expanded": "false", "aria-controls": asideId, text: asideLabel });
    const close = h("button", { type: "button", class: "btn sf-aside-close", "aria-label": tx("Close preview"), title: tx("Close preview"), text: "×" });
    drawer = h("aside", { class: "sf-aside", id: asideId, "aria-label": asideLabel }, close, aside);
    const show = (on) => {
      el.classList.toggle("peek", on);
      peek.setAttribute("aria-expanded", String(on));
      (on ? close : peek).focus();
    };
    peek.addEventListener("click", () => show(!el.classList.contains("peek")));
    close.addEventListener("click", () => show(false));
    // Escape closes the preview first, not the whole editor.
    drawer.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || !el.classList.contains("peek") || getComputedStyle(close).display === "none") return;
      e.preventDefault();
      e.stopPropagation();
      show(false);
    });
    // The aside's own controls (the assistant's test chat) are not settings: typing there changes nothing to save.
    for (const type of ["input", "change"]) drawer.addEventListener(type, (e) => e.stopPropagation());
    side = h("div", { class: "sf-side" }, list, peek);
  }
  const el = h("div", { class: `sf${aside ? " with-aside" : ""}` }, side, main, drawer);

  // On a phone the list opens from the button in a panel over the form (a popover: Escape closes it with the focus back on
  // the button, a tap elsewhere with the focus where it was made: in the form). A choice in it closes it. The same limit as
  // admin.css.
  const phone = matchMedia("(max-width:760px)");
  const placeList = () => {
    const at = document.activeElement;
    if (phone.matches) {
      list.popover = "auto";
      pick.popoverTargetElement = list;
      side.prepend(pick);
      if (list.contains(at)) pick.focus({ preventScroll: true });
    } else {
      list.popover = null;
      list.removeAttribute("style");
      pick.remove();
      if (at === pick) list.querySelector('[aria-selected="true"]')?.focus({ preventScroll: true });
    }
  };
  let placed = phone.matches;
  if (placed) placeList();
  new ResizeObserver(() => {
    if (placed === phone.matches) return;
    placed = phone.matches;
    placeList();
  }).observe(el);
  // Its size is known once it is open: placed then, and drawn from the next frame.
  list.addEventListener("beforetoggle", (e) => {
    if (e.newState === "open") list.style.visibility = "hidden";
  });
  // In a low window the panel covers its button: the second press of a double click there lands on a category and
  // chooses none. Only a press that begins in the panel counts.
  let pressed = false;
  list.addEventListener("mousedown", (e) => (pressed ||= e.detail < 2), true);
  list.addEventListener("toggle", (e) => {
    const open = e.newState === "open";
    pressed = false;
    pick.setAttribute("aria-expanded", String(open));
    if (!open) return;
    placeMenu(list, pick.getBoundingClientRect());
    list.style.visibility = "";
    list.querySelector('[aria-selected="true"]')?.focus({ preventScroll: true });
  });
  list.addEventListener(
    "click",
    (e) => {
      if (!phone.matches || !e.target.closest(".sf-tab")) return;
      if (e.detail > 1 && !pressed) return e.stopPropagation();
      list.hidePopover();
      // A category starts at its title: here the whole window scrolls, and stood where the one before was left.
      const body = el.closest(".dlg-body");
      if (body) body.scrollTop = 0;
    },
    true,
  );
  return {
    el,
    select: (key, focus = false) => {
      const page = pages.find((p) => p.key === key);
      if (page) select(page, focus);
    },
    /** Shows the category of a control (one the server refused, say); with `focus`, the control gets the focus. */
    reveal: (control, focus = true) => {
      const page = control && pages.find((p) => p.panel.contains(control));
      if (!page) return false;
      if (page.panel.hidden) select(page);
      unfold(control);
      if (focus) control.focus();
      refreshMarks();
      return true;
    },
    current: () => pages.find((p) => !p.panel.hidden)?.key ?? null,
    /** A category's name, by its key. */
    label: (key) => pages.find((p) => p.key === key)?.label ?? null,
    refreshMarks,
  };
}

/** Opens the folded groups around a control, so it can be seen and focused. */
function unfold(control) {
  for (let d = control?.closest?.("details"); d; d = d.parentElement?.closest("details")) d.open = true;
}

/**
 * Help texts under fields in one line, with «?» to read the rest (also open while the field has the focus): measured
 * once the category is on screen (a hidden one has no size). Error messages and warnings are never shortened.
 */
function shortHelp(panel) {
  requestAnimationFrame(() => {
    for (const hint of panel.querySelectorAll(".hint:not(.bad):not([data-field-error]), .check-hint, .row-hint")) {
      if (hint.dataset.short || !hint.textContent.trim() || hint.querySelector("a, button, input, .notice")) continue;
      // Details a field already keeps behind its own «?» (field, helpLine): nothing more to fold.
      if (hint.classList.contains("help-text") || hint.parentElement?.querySelector(":scope > .hint-more")) continue;
      hint.dataset.short = "1";
      hint.classList.add("one-line");
      if (hint.scrollHeight <= hint.clientHeight + 1) {
        hint.classList.remove("one-line");
        continue;
      }
      const more = h("button", { type: "button", class: "hint-more", "aria-expanded": "false", title: tx("Read more"), "aria-label": tx("Read more"), text: "?" });
      more.addEventListener("click", (e) => {
        // Inside a label: the click opens the text, it does not go to the field.
        e.preventDefault();
        const open = more.getAttribute("aria-expanded") !== "true";
        more.setAttribute("aria-expanded", String(open));
        hint.classList.toggle("open", open);
      });
      // The «?» at the end of the line: the hint and it in one row.
      const line = h("span", { class: "hint-line" });
      hint.before(line);
      line.append(hint, more);
    }
  });
}

/**
 * The footer of a form in categories: the notes before saving, the error of the last save, a line while changes are
 * not saved yet, and the Save button (`save`, null for a role that may only read), always in view.
 */
export function sectionFoot(notes, msg, save, extra = null, { create = false } = {}) {
  if (msg) answerRoom(msg);
  // The save state (lib/saving.js): «Unsaved changes» while the form differs, «No changes» on the button otherwise.
  const unsaved = h("span", { class: "sf-unsaved save-status", role: "status", hidden: true });
  // `extra`: a field that goes with the save itself, such as the change note of a version.
  const foot = h("div", { class: "sf-foot" }, notes?.el ?? null, msg, extra ? h("div", { class: "sf-extra" }, extra) : null, h("div", { class: "sf-actions" }, unsaved, save && notes ? notes.for(save) : save));
  // The form holding it exists once it is drawn: a change anywhere in it shows the line.
  requestAnimationFrame(() => {
    const form = foot.closest("form");
    if (form) trackSave(form, save, unsaved, { create });
    // A phone scrolls the whole dialog under the row of categories and this footer, both sticky: their heights are the
    // body's scroll padding (admin.css), so a field that gets the focus (the test chat's question) stops clear of both.
    const body = foot.closest(".dlg-body");
    const bar = form?.querySelector(":scope>.sf>.sf-side");
    if (!body) return;
    const sizes = new ResizeObserver(() => {
      body.style.setProperty("--sf-foot-h", `${foot.offsetHeight}px`);
      body.style.setProperty("--sf-bar-h", `${bar?.offsetHeight ?? 0}px`);
    });
    sizes.observe(foot);
    if (bar) sizes.observe(bar);
  });
  return foot;
}

/**
 * What Save answers, in the footer as formActions' (ui.js) is in a dialog's foot: at most about a third of the dialog,
 * then it scrolls, with the arrow keys too (form.css .form-answer); when it grows (its details opened), a refused field
 * it would cover moves up with it.
 */
function answerRoom(msg) {
  msg.classList.add("form-answer");
  if (typeof ResizeObserver !== "function") return;
  let tall = 0;
  new ResizeObserver(() => {
    if (msg.scrollHeight > msg.clientHeight + 1) msg.tabIndex = 0;
    else msg.removeAttribute("tabindex");
    const grown = tall && msg.offsetHeight - tall;
    tall = msg.offsetHeight;
    const refused = grown > 0 && msg.closest("form")?.querySelector('[aria-invalid="true"]');
    if (refused) clearOfFooter(refused);
  }).observe(msg);
}

/** A group of related fields in a category: a card with an optional title and one line saying what it is for. */
export function group(title, intro, ...content) {
  return h(
    "div",
    { class: "sf-group", ...(title ? { role: "group", "aria-label": title } : {}) },
    title ? h("h4", { text: title }) : null,
    intro ? h("p", { class: "muted small sf-group-intro", text: intro }) : null,
    ...content,
  );
}

/**
 * A group most people never change, folded under its title (the advanced settings): open by itself when one of its
 * values is set (`open`), or when a value in it must be corrected.
 */
export function fold(title, open, ...content) {
  return h("details", { class: "sf-group sf-fold", open: !!open }, h("summary", {}, h("span", { text: title })), h("div", { class: "sf-fold-body" }, ...content));
}
