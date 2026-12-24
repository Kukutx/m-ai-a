// ------------------------------------------------------------------ the form pattern (docs/console-form-pattern.md)
// One way to lay out a dialog's or a page's form, as mature settings pages do (Stripe, Linear, Vercel, GitHub; the
// form controls of Bootstrap Italia): the basics first, the rest folded under «Advanced settings»; values the product
// already knows filled in; one short hint under a control and the details behind «?» right after its label; two
// fields side by side share their top edge, and a hidden field leaves no empty cell. Styles: form.css.
import { tx } from "./i18n.js";
import { bareLabel } from "./labels.js";
import { formAnswer, h, helpToggle, keepClear } from "./ui.js";
import { trackSave } from "./saving.js";

export { bareLabel };

let names = 0;

/**
 * A labelled control: the label with its «?» (when there is `more`) on one line, the control, then the one-line
 * `hint` (a text or an element). Same arguments as ui.js field(); the control remembers its label for error messages
 * (without «(optional)», bareLabel) and is named by the label alone, reading the hint as its description, so «?» is never part of its name.
 */
export function field(label, input, hint, more) {
  const control = input instanceof HTMLElement && ["INPUT", "SELECT", "TEXTAREA"].includes(input.tagName) ? input : (input?.querySelector?.("input, select, textarea") ?? null);
  if (control && typeof label === "string" && !control.dataset.label) control.dataset.label = bareLabel(label);
  const name = h("span", { id: `fm-name-${++names}` }, label);
  const help = more ? helpToggle(more, { cls: "hint help-text" }) : null;
  const shown = hint ? h("span", { class: "hint", id: `${name.id}-hint` }, hint) : null;
  if (control) {
    control.setAttribute("aria-labelledby", name.id);
    if (shown) control.setAttribute("aria-describedby", [control.getAttribute("aria-describedby"), shown.id].filter(Boolean).join(" "));
    control.id ||= `${name.id}-control`;
  }
  // The label points at the control: a click on its name goes to the field, a click on «?» opens the details.
  const el = h("label", { class: "fm-field", for: control?.id }, h("span", { class: "label-line fm-label" }, name, help?.button), input, shown, help?.text);
  // Its parts, for setHint().
  el.fmParts = { name, control, hint: shown, help: help?.text ?? null };
  return el;
}

/**
 * Sets the one-line hint of a field() (a text, an element, or null to drop it), keeping the control's description
 * in step: a hidden hint is not read either.
 */
export function setHint(label, hint) {
  const parts = label.fmParts;
  let line = parts.hint;
  const control = parts.control;
  if (!line) {
    // Where field() puts it: after the control, before the details of «?».
    line = parts.hint = h("span", { class: "hint", id: `${parts.name.id}-hint` });
    if (parts.help) parts.help.before(line);
    else label.append(line);
  }
  line.replaceChildren(...(hint ? [hint] : []));
  line.hidden = !hint;
  if (!control) return;
  const ids = (control.getAttribute("aria-describedby") ?? "").split(" ").filter((id) => id && id !== line.id);
  if (hint) ids.push(line.id);
  if (ids.length) control.setAttribute("aria-describedby", ids.join(" "));
  else control.removeAttribute("aria-describedby");
}

/**
 * Fields side by side (two on a wide screen, one under the other on a narrow one). A hidden field takes no cell: its
 * neighbour spans the row. Their labels, controls and hints line up row by row, so the controls share their top
 * edge even when one label wraps (CSS subgrid).
 */
export const row = (...fields) => h("div", { class: "fm-row" }, ...fields);

/** A field for a short value (a time zone, a number of months), as wide as such a value needs, not the whole form. */
export const narrow = (field) => h("div", { class: "fm-row fm-narrow" }, field);

/** A short field before a long one in a row (a method before its address, as API tools show them): the first as wide as it needs. */
export const lead = (short, long) => h("div", { class: "fm-row fm-lead" }, short, long);

/**
 * A tick box with its text, the «?» right after the text, and the one-line hint under it. `more`: the details.
 */
export function check(input, text, hint, more) {
  const id = `fm-check-${++names}`;
  const help = more ? helpToggle(more, { cls: "hint help-text fm-check-help" }) : null;
  const shown = hint ? h("span", { class: "hint check-hint", id: `${id}-hint` }, hint) : null;
  if (shown) input.setAttribute("aria-describedby", [input.getAttribute("aria-describedby"), shown.id].filter(Boolean).join(" "));
  // Named by its text alone: «?» is no part of its name.
  if (help) input.setAttribute("aria-labelledby", id);
  // The text and its «?» in one line of text, so the «?» follows the last word when the text wraps.
  const label = h("label", { class: "check fm-check-label" }, input, h("span", { class: "fm-check-body" }, h("span", { class: "fm-check-text", id }, text), help?.button));
  return h("div", { class: "fm-check" }, label, shown, help?.text);
}

/**
 * The settings most people never change, folded under «Advanced settings» and closed (GitHub's and Vercel's
 * "Advanced", Bootstrap Italia's collapse). It opens by itself when one of its fields is invalid, so the browser's
 * message and the console's mark (ui.js reveal) are seen.
 */
export function advanced(...children) {
  const fold = h("details", { class: "fm-more" }, h("summary", {}, h("span", { text: tx("Advanced settings") })), h("div", { class: "fm-more-body" }, ...children));
  fold.addEventListener("invalid", () => (fold.open = true), true);
  return fold;
}

/** A control with its unit at its end (a currency, "days"): the unit is part of its description, not of its value. */
export function unit(input, text) {
  const tag = h("span", { class: "fm-unit", id: `fm-unit-${++names}`, text });
  const box = h("span", { class: "fm-affix" }, input, tag);
  /** Changes the unit, or hides it with null; the control reads it as part of its description while it shows. */
  box.setUnit = (next) => {
    tag.textContent = next ?? "";
    tag.hidden = !next;
    const ids = (input.getAttribute("aria-describedby") ?? "").split(" ").filter((id) => id && id !== tag.id);
    if (next) ids.unshift(tag.id);
    if (ids.length) input.setAttribute("aria-describedby", ids.join(" "));
    else input.removeAttribute("aria-describedby");
  };
  box.setUnit(text);
  return box;
}

/**
 * A line in a form that must be seen, not only read in a list's value (a setting that leaves the chat on no site, a
 * box unticked meanwhile): the console's warning colour, with an optional «?». `plain`: a fact to know, nothing wrong
 * (where a provider processes the data): the colour of a hint.
 */
export function note(text, more, { plain = false } = {}) {
  const help = more ? helpToggle(more, { tag: "p", cls: "small help-text" }) : null;
  return h("div", { class: plain ? "muted fm-note" : "notice warn fm-note", role: "status" }, h("p", { class: "fm-note-line" }, h("span", { text }), help?.button), help?.text);
}

/**
 * A value the form fills in from what the product knows (a model's name and price) and keeps in step while the
 * person has not changed it; once they type, it is theirs. `auto` says whether the value shown is still the filled one.
 */
export function follow(input, auto = true) {
  let filled = auto;
  input.addEventListener("input", () => (filled = input.value.trim() === ""));
  return {
    get auto() {
      return filled;
    },
    set(value) {
      if (!filled) return;
      input.value = value ?? "";
    },
  };
}

/** How long a saved form's bar stays in view: as long as the message at the bottom of the window (saving.js toast). */
const SAVED_MS = 5000;

/**
 * The actions of a form on a page: the error or notice line (`msg`), the save state and the button, as a bar that stays
 * at the bottom of the window while the form has changes and is longer than it (`sticky`, the default); with nothing
 * changed it rests at the end of the form (form.css). Call `saved()` after a save
 * that worked, with the form's guardUnsaved function called first (the fields are then what is saved). `staysOpen`: a
 * form in a dialog that stays open after its save, so typing goes on while it saves (ui.js busySubmit holds the others).
 * `extra`: a button at the bar's start (restore, remove). On a phone a page's form keeps it at its end, above the bar,
 * which holds only the state and the button there: one row.
 * On a page with nothing changed there is nothing to do, and no bar (1.0.60): it comes with the first change, under the
 * fields, and then stays until the page is drawn again, so what is below it moves once. Beside `extra` only its button is
 * not there yet; where `msg` holds an answer, and before a form that creates, it is (form.css .at-rest).
 */
export function saveBar(form, button, { msg = null, sticky = true, label, create = false, extra = null, savedAt = null, staysOpen = false } = {}) {
  const status = h("span", { class: "save-status", role: "status", hidden: true });
  if (staysOpen) form.dataset.staysOpen = "";
  const line = h("div", { class: "save-row" }, extra, h("span", { class: "save-gap" }), status, button);
  const bar = h("div", { class: `save-bar${sticky ? " sticky" : ""}${savedAt || staysOpen ? "" : " at-rest"}` }, msg, line);
  // Seen before the bar measures itself, below.
  if (typeof MutationObserver === "function") {
    const first = new MutationObserver(() => {
      if (!form.dataset.dirty) return;
      first.disconnect();
      bar.classList.remove("at-rest");
    });
    first.observe(form, { attributeFilter: ["data-dirty"] });
  }
  const el = extra && sticky && !staysOpen && typeof matchMedia === "function" ? besideOrAbove(bar, line, extra) : bar;
  if (sticky) {
    keepClear(bar);
    if (msg) formAnswer(msg, ".save-bar");
    // The bar comes up with the first change: the field being changed stays above it.
    if (typeof MutationObserver === "function")
      new MutationObserver(([first]) => {
        const field = document.activeElement;
        if (first.oldValue !== null || !form.dataset.dirty || !form.contains(field) || bar.contains(field)) return;
        if (field.getBoundingClientRect().bottom > bar.getBoundingClientRect().top) field.scrollIntoView({ block: "nearest" });
      }).observe(form, { attributeFilter: ["data-dirty"], attributeOldValue: true });
  }
  // Just saved, the bar stays where it is while «Saved at …» is read, then rests at the form's end.
  let resting;
  const holdSaved = () => {
    bar.classList.add("just-saved");
    clearTimeout(resting);
    resting = setTimeout(() => bar.classList.remove("just-saved"), SAVED_MS);
  };
  // `savedAt`: a page drawn again after its save still says when.
  const state = trackSave(form, button, status, { ...(label ? { label } : {}), create, savedAt });
  if (savedAt && Date.now() - savedAt < SAVED_MS) holdSaved();
  return { el, saved: (...said) => (holdSaved(), state.saved(...said)), draw: state.draw };
}
/** `bar` with `extra` at the start of its `line`, or before the bar while the window is a phone's (form.css .save-end). */
function besideOrAbove(bar, line, extra) {
  const end = h("div", { class: "save-end" }, bar);
  const phone = matchMedia("(max-width: 760px)");
  let shown = false;
  const place = () => {
    // Its page is gone.
    if (shown && !end.isConnected) return phone.removeEventListener("change", place);
    shown = end.isConnected;
    (phone.matches ? end : line).prepend(extra);
  };
  place();
  phone.addEventListener("change", place);
  return end;
}
