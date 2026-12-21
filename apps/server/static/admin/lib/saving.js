// ------------------------------------------------------------------ saving (1.0.55)
// One way every view says what a save did, as mature consoles do (Stripe, Linear, GitHub settings): a short message at
// the bottom of the window («Saved»), read by screen readers; «Saved at 15:32» by the button; «Unsaved changes» while the
// form differs from what was drawn or saved; a button that says when there is nothing to save instead of doing nothing.
// A failure stays in the form with what was typed (errorNotice). Long page forms keep their actions in view while the
// page scrolls (a sticky bar); dialogs have their sticky footer (lib/sections.js sectionFoot, which uses the same state).
import { LANG, tx } from "./i18n.js";
import { announce, h, isGuarded } from "./ui.js";

/** A time of day as the console's language writes it (15:32). */
export const clock = (d = new Date()) => d.toLocaleTimeString(LANG, { hour: "2-digit", minute: "2-digit" });

/** How long a message stays at the bottom of the window (longer with a button in it); hovering or focusing it keeps it. */
const TOAST_MS = 5000;
const TOAST_ACTION_MS = 9000;

let host = null;
let hideTimer;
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
    host.addEventListener("focusin", () => clearTimeout(hideTimer));
    host.addEventListener("focusout", () => later(TOAST_MS));
  }
  if (!host.isConnected) document.body.append(host);
  const close = h("button", { class: "toast-close", type: "button", "aria-label": tx("Close"), title: tx("Close"), text: "×", onclick: () => hide() });
  const act = action
    ? h("button", { class: "toast-action", type: "button", text: action.label, onclick: () => {
        hide();
        action.run();
      } })
    : null;
  host.replaceChildren(h("div", { class: `toast ${tone}`, "data-tone": tone }, h("span", { class: "toast-mark", "aria-hidden": "true" }), h("span", { class: "toast-text", text }), act, close));
  try {
    // Shown again, so it is above a dialog opened since.
    if (host.matches(":popover-open")) host.hidePopover();
    host.showPopover();
  } catch {
    // A browser without popovers: shown in the page.
    host.classList.add("toast-inline");
  }
  host.hidden = false;
  // `quiet`: a status line on the page already says it (trackSave).
  if (!quiet) announce(action ? `${text} ${action.label}.` : text);
  later(action ? TOAST_ACTION_MS : TOAST_MS);
}
function later(ms) {
  clearTimeout(hideTimer);
  hideTimer = setTimeout(hide, ms);
}
function hide() {
  clearTimeout(hideTimer);
  if (!host) return;
  try {
    if (host.matches(":popover-open")) host.hidePopover();
  } catch {}
  host.hidden = true;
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
  const draw = () => {
    const dirty = !!form.dataset.dirty;
    // A form not watched for changes cannot know it has none: its button stays as it is.
    if (button && !create && isGuarded(form)) {
      button.textContent = dirty ? label : tx("No changes");
      button.classList.toggle("primary", dirty);
      button.classList.toggle("save-idle", !dirty);
      if (dirty) button.removeAttribute("aria-disabled");
      else button.setAttribute("aria-disabled", "true");
    }
    if (status) {
      status.dataset.state = dirty ? "unsaved" : savedAt ? "saved" : "";
      status.textContent = dirty ? tx("Unsaved changes") : savedAt ? tx("Saved at {0}", clock(savedAt)) : "";
      status.hidden = !status.textContent;
    }
  };
  new MutationObserver(draw).observe(form, { attributes: true, attributeFilter: ["data-dirty"] });
  if (button && !create) {
    // Enter in a field presses the default button too: with nothing changed it sends nothing and says so.
    button.addEventListener("click", (e) => {
      if (form.dataset.dirty || !isGuarded(form) || button.getAttribute("aria-busy") === "true") return;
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
    /** After a save: «Saved at …» by the button and «Saved.» (or `text`) at the bottom of the window. */
    saved(text = tx("Saved.")) {
      savedAt = new Date();
      draw();
      // busy() gives the button back after the save's handler ends: drawn again once it has.
      setTimeout(draw);
      // The status line (a live region) says «Saved at …» to screen readers.
      toast(text, { quiet: !!status });
    },
    draw,
  };
}

/**
 * The actions of a form on a page: the error or notice line (`msg`), the save state and the button, as a bar that stays
 * at the bottom of the window while the form is longer than it (`sticky`, the default). Call `saved()` after a save
 * that worked, with the form's guardUnsaved function called first (the fields are then what is saved).
 */
export function saveBar(form, button, { msg = null, sticky = true, label, create = false, extra = null, savedAt = null } = {}) {
  const status = h("span", { class: "save-status", role: "status", hidden: true });
  const bar = h("div", { class: `save-bar${sticky ? " sticky" : ""}` }, msg, h("div", { class: "save-row" }, extra, h("span", { class: "save-gap" }), status, button));
  // `savedAt`: a page drawn again after its save still says when.
  const state = trackSave(form, button, status, { ...(label ? { label } : {}), create, savedAt });
  return { el: bar, saved: state.saved, draw: state.draw };
}
