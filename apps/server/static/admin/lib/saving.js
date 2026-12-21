// ------------------------------------------------------------------ saving (1.0.55)
// One way every view says what a save did, as mature consoles do (Stripe, Linear, GitHub settings): a short message at
// the bottom of the window («Saved»), read by screen readers; «Saved at 15:32» by the button; «Unsaved changes» while the
// form differs from what was drawn or saved; a button that says when there is nothing to save instead of doing nothing.
// A failure stays in the form with what was typed (errorNotice). Long page forms keep their actions in view while the
// page scrolls (form.js saveBar); dialogs keep theirs in view too (ui.js formActions, lib/sections.js sectionFoot).
import { LANG, tx } from "./i18n.js";
import { announce, h, hasChanges, isGuarded } from "./ui.js";

/** A time of day as the console's language writes it (15:32). */
export const clock = (d = new Date()) => d.toLocaleTimeString(LANG, { hour: "2-digit", minute: "2-digit" });

/** How long a message stays at the bottom of the window (longer with a button in it); hovering or focusing it keeps it. */
const TOAST_MS = 5000;
const TOAST_ACTION_MS = 9000;

let host = null;
let hideTimer;
/** Where the focus was before it went into the toast: it goes back there when the toast closes. */
let cameFrom = null;
const isModal = (d) => {
  try {
    return d.matches(":modal");
  } catch {
    return true;
  }
};
/**
 * Where the toast lives: in the open modal dialog on top, else the page. A modal dialog makes everything outside it inert,
 * a popover drawn over it included, so only there can its button be pressed or reached with Tab.
 */
const toastPlace = () => [...document.querySelectorAll("dialog[open]")].filter(isModal).at(-1) ?? document.body;
/**
 * A short message at the bottom of the window for a few seconds (a toast), said to screen readers (announce: polite,
 * in the open dialog when there is one). `tone`: ok (a check), warn (a mark that asks to look), info. `action`:
 * { label, run } for one button in it, such as «See the answer». A new message replaces the one shown.
 */
export function toast(text, { tone = "ok", action = null, quiet = false } = {}) {
  if (!host) {
    // In the top layer (a popover), so it shows over an open dialog too.
    host = h("div", { class: "toast-host", popover: "manual" });
    host.addEventListener("mouseenter", () => clearTimeout(hideTimer));
    host.addEventListener("mouseleave", () => later(TOAST_MS));
    host.addEventListener("focusin", (e) => {
      clearTimeout(hideTimer);
      if (!host.contains(e.relatedTarget)) cameFrom = e.relatedTarget;
    });
    host.addEventListener("focusout", () => later(TOAST_MS));
  }
  settle();
  const close = h("button", { class: "toast-close", type: "button", "aria-label": tx("Close"), title: tx("Close"), text: "×", onclick: () => hide() });
  const act = action
    ? h("button", { class: "toast-action", type: "button", text: action.label, onclick: () => {
        hide();
        action.run();
      } })
    : null;
  host.replaceChildren(h("div", { class: `toast ${tone}`, "data-tone": tone }, h("span", { class: "toast-mark", "aria-hidden": "true" }), h("span", { class: "toast-text", text }), act, close));
  show();
  // `quiet`: a status line on the page already says it (trackSave).
  if (!quiet) announce(action ? `${text} ${action.label}.` : text);
  later(action ? TOAST_ACTION_MS : TOAST_MS);
}
/** Moves the toast where it can be used (toastPlace); a dialog it is in takes it back to the page, still shown, when it closes. */
function settle() {
  const place = toastPlace();
  if (place === document.body ? host.isConnected && !host.closest?.("dialog") : host.parentNode === place) return;
  place.append(host);
  if (place !== document.body) place.addEventListener("close", () => {
    if (host.hidden || (host.isConnected && host.parentNode !== place)) return;
    settle();
    show();
  }, { once: true });
}
function show() {
  try {
    // Shown again, so it is above a dialog opened since.
    if (host.matches(":popover-open")) host.hidePopover();
    host.showPopover();
  } catch {
    // A browser without popovers: shown in the page.
    host.classList.add("toast-inline");
  }
  host.hidden = false;
}
function later(ms) {
  clearTimeout(hideTimer);
  hideTimer = setTimeout(hide, ms);
}
function hide() {
  clearTimeout(hideTimer);
  if (!host) return;
  const focused = host.contains?.(document.activeElement) ?? false;
  try {
    if (host.matches(":popover-open")) host.hidePopover();
  } catch {}
  host.hidden = true;
  // Closed from the keyboard (×, its button): the focus goes back where it was, not to the page's start.
  if (focused && cameFrom?.isConnected) cameFrom.focus();
  cameFrom = null;
}
/** The message shown now, if any (tests). */
export const toastText = () => (host && !host.hidden ? (host.querySelector(".toast-text")?.textContent ?? "") : "");

/**
 * The save state of `form`, drawn on `button` and `status`: while the form differs from what was drawn or saved (its
 * guardUnsaved mark, data-dirty), the button reads `label` and `status` «Unsaved changes»; with nothing changed the
 * button reads «No changes», is marked unavailable (aria-disabled: it keeps the focus) and a press says so; after
 * `saved()`, «Saved at 15:32» until the next change. `create`: a form that makes something new can always be sent, so
 * only the status line changes. Returns { saved, draw }.
 */
export function trackSave(form, button, status, { label = button?.textContent ?? tx("Save"), create = false, savedAt = null } = {}) {
  // Its button saves: leaving it with changes offers «Save» (ui.js mayLeave).
  if (button) button.dataset.saves = "";
  // A save another line on the page says (saved(text, { said: true })): the status line changes without being read out.
  let quiet = false;
  const draw = () => {
    const dirty = !!form.dataset.dirty;
    // A form not watched for changes cannot know it has none: its button stays as it is.
    if (button && !create && isGuarded(form)) {
      const text = dirty ? label : tx("No changes");
      if (button.textContent !== text && button.getAttribute("aria-busy") !== "true") button.textContent = text;
      button.classList.toggle("primary", dirty);
      button.classList.toggle("save-idle", !dirty);
      if (dirty) button.removeAttribute("aria-disabled");
      else button.setAttribute("aria-disabled", "true");
    }
    if (status) {
      // Written only when it changes: a status line is read out each time its text is set, not on every key typed.
      const text = dirty ? tx("Unsaved changes") : savedAt ? tx("Saved at {0}", clock(savedAt)) : "";
      status.dataset.state = dirty ? "unsaved" : savedAt ? "saved" : "";
      if (status.textContent !== text) {
        if (quiet) status.setAttribute("aria-live", "off");
        else status.removeAttribute("aria-live");
        status.textContent = text;
      }
      status.hidden = !text;
    }
  };
  // A page without MutationObserver (a minimal test DOM) draws the state once.
  if (typeof MutationObserver === "function") new MutationObserver(draw).observe(form, { attributes: true, attributeFilter: ["data-dirty"] });
  if (button && !create) {
    // Enter in a field presses the default button too: with nothing changed it sends nothing and says so. Each field is
    // compared first, so a change that sent no event (a browser's autofill) is saved, not refused.
    button.addEventListener("click", (e) => {
      if (!isGuarded(form) || button.getAttribute("aria-busy") === "true" || hasChanges(form)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      toast(tx("No changes to save."), { tone: "info" });
    });
  }
  draw();
  // The form is usually guarded right after it is drawn (guardUnsaved): drawn again then.
  queueMicrotask(draw);
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(draw);
  return {
    /**
     * After a save: «Saved at …» by the button and «Saved.» (or `text`) at the bottom of the window. `said`: a line of
     * the view already tells screen readers (with what to do next), so this one is only shown.
     */
    saved(text = tx("Saved."), { said = false } = {}) {
      savedAt = new Date();
      quiet = said;
      draw();
      quiet = false;
      // busy() gives the button back after the save's handler ends: drawn again once it has.
      setTimeout(draw);
      // The status line (a live region) says «Saved at …» to screen readers. With a change made while it saved, it
      // still says «Unsaved changes», so nothing new is read out: the toast says it then, after the save's own words.
      const left = !!form.dataset.dirty;
      toast(left ? tx("{0} Changes made since are not saved yet.", text) : text, { quiet: !!status && !left });
    },
    draw,
  };
}
