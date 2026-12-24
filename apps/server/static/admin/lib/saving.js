// ------------------------------------------------------------------ saving (1.0.55)
// One way every view says what a save did, as mature consoles do (Stripe, Linear, GitHub settings): a short message at
// the bottom of the window («Saved»), read by screen readers; «Saved at 15:32» by the button; «Unsaved changes» while the
// form differs from what was drawn or saved; a button that says when there is nothing to save instead of doing nothing.
// A failure stays in the form with what was typed (errorNotice). Long page forms keep their actions in view while the
// page scrolls (form.js saveBar); dialogs keep theirs in view too (ui.js formActions, lib/sections.js sectionFoot).
import { LANG, tx } from "./i18n.js";
import { onIdentityChange } from "./session.js";
import { announce, h, hasChanges, isGuarded } from "./ui.js";

/** A time of day as the console's language writes it (15:32). */
export const clock = (d = new Date()) => d.toLocaleTimeString(LANG, { hour: "2-digit", minute: "2-digit" });

/** How long a message stays at the bottom of the window (longer with a button in it); hovering or focusing it keeps it. */
const TOAST_MS = 5000;
const TOAST_ACTION_MS = 9000;

/**
 * What the toast never covers, on a page and in a window: the bars with a form's Save and what they say of it (on a page,
 * in a dialog, in a dialog with sections), and the reply box of an open request with its Send.
 */
const BARS = ".save-bar, .form-actions, .sf-foot, .ib-composer";
/** The quick replies open over the reply box: not covered while there is room elsewhere. */
const PICKER = ".qr-pop";
/** The way out of a window, at its top. */
const CLOSE = ".dlg-close";
/** What a person presses in a window: every button and link in it, but the «?» beside a name, of which a form has many. */
const PRESSED = "button:not(.hint-more), a[href], input[type=submit], input[type=button], [role=button]";
/** Pressed too, mostly to set something: a fold's name, a list, a box to tick with its words, a file to choose. */
const CHOICES = "summary, select, [role=option], input:is([type=checkbox], [type=radio], [type=file]), label:has(input:is([type=checkbox], [type=radio]))";
/**
 * But in a list as long as a page (a source's documents, its folders), whose rows go by under the toast as on a page:
 * clear of every button in it, the toast would stand in its middle, over the row just changed.
 */
const LISTED = ".sp :is(table, .sp-folders)";
/** Room (px) between a bar, or a button, and the toast above it. */
const ABOVE_BAR = 12;
/** How long (ms) after its last scroll a window rests: until then its buttons go by under the toast. */
const SCROLL_REST_MS = 150;

let host = null;
let hideTimer;
let watching = false;
/** When something was scrolled last (performance.now()). */
let scrolledAt = -Infinity;
/** The toast's own `bottom` (px, admin.css) and the size of the screen it was read at (keepOffWindow). */
let rest = null;
/** What the toast was placed for last, as text: the screen's size (keepOffBars), and all it keeps off in a window. */
let placedFor = "";
/** Tells when a form's first change after the toast is made (its data-dirty): what the toast says is over then. */
let changes = null;
/** Where the focus was before it went into the toast: it goes back there when the toast closes. */
let cameFrom = null;
/**
 * The toast shown ({ text, options }), and those that wait until it is gone: an alert (toast's `onGone`), then the messages
 * the person closes (`until`), the last one first; `unread`: not shown yet.
 */
let shown = null;
let aside = null;
let kept = [];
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
 * { label, run } for one button in it, such as «See the answer». A new message replaces the one shown, and the next
 * change in a form takes it away, so «Saved» never stands over a form changed again; one with a button stays.
 * `onGone`, for an alert, which comes by itself and not after what the person did: it never takes the place of another
 * toast (how a save went), but is shown after it; one that was shown before that toast is shown again. A newer alert takes
 * an alert's place for good. Called once it is gone: pressed, closed, or its time over.
 * `until`, for how something went that the person no longer waited for: "closed", until they close it or press its button;
 * another message takes its place only for its own time, and an alert goes first. "seen": its time is over only with the
 * page in front. Neither goes with a page left or a form changed.
 */
export function toast(text, options = {}) {
  const { tone = "ok", action = null, quiet = false, onGone = null, until = null } = options;
  const now = shown?.options;
  if (onGone && now && !now.onGone && now.until !== "closed") {
    aside = { text, options, unread: true };
    return;
  }
  if (until === "closed" && (now?.onGone || aside)) {
    kept.push({ text, options, unread: true });
    return;
  }
  if (!host) {
    document.addEventListener("visibilitychange", () => shown?.options.until === "seen" && later(TOAST_MS));
    // In the top layer (a popover), so it shows over an open dialog too.
    host = h("div", { class: "toast-host", popover: "manual" });
    // It stays while the pointer is moved onto it to read it. A message that comes up under a pointer at rest is not that:
    // there the browser says that the pointer entered and moved, by nothing.
    host.addEventListener("pointermove", (e) => (e.movementX || e.movementY) && clearTimeout(hideTimer));
    host.addEventListener("pointerleave", () => later(TOAST_MS));
    host.addEventListener("focusin", (e) => {
      clearTimeout(hideTimer);
      if (!host.contains(e.relatedTarget)) cameFrom = e.relatedTarget;
    });
    host.addEventListener("focusout", () => later(TOAST_MS));
    document.addEventListener("scroll", () => (scrolledAt = performance.now()), { capture: true, passive: true });
    if (typeof MutationObserver === "function") {
      changes = new MutationObserver((records) => {
        if (!host.hidden && !stays() && records.some((r) => r.oldValue === null && r.target.dataset.dirty)) hide();
      });
      changes.observe(document.body, { subtree: true, attributeFilter: ["data-dirty"], attributeOldValue: true });
    }
  }
  // The focus on a button of the toast shown goes on one of the new toast's, and from there back where it was before.
  const held = host.contains?.(document.activeElement) ?? false;
  const back = cameFrom;
  if (!onGone && now?.onGone) aside = shown;
  if (now?.until === "closed") kept.push(shown);
  shown = { text, options };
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
  // What was changed before the message is not the next change.
  changes?.takeRecords();
  // `quiet`: a status line on the page already says it (trackSave).
  if (!quiet) announce(action ? `${text} ${action.label}.` : text);
  later(action ? TOAST_ACTION_MS : TOAST_MS);
  if (!held) return;
  // It stays while the focus is in it (focusin).
  (act ?? close).focus();
  cameFrom = back;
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
  host.style.removeProperty("bottom");
  hold();
  rest = null;
  placedFor = screenSize();
  keepOff(true);
  if (!watching && typeof requestAnimationFrame === "function") {
    watching = true;
    requestAnimationFrame(watchBars);
  }
}
/** Keeps the toast where it stands now, `up` px higher, whatever bar or page comes and goes under it. */
function hold(up = 0) {
  const bottom = Number.parseFloat(getComputedStyle(host).bottom);
  if (Number.isFinite(bottom)) host.style.bottom = `${bottom + up}px`;
}
/** On every frame while the toast shows: the page scrolls, a bar grows, a form's first change brings its bar up. */
function watchBars() {
  watching = !host.hidden;
  if (!watching) return;
  keepOff();
  requestAnimationFrame(watchBars);
}
const screenSize = () => `${globalThis.innerWidth}x${globalThis.innerHeight}`;
/** Whole on the screen: a phone turned on its side can leave it above the top, where it covers nothing and nobody sees it. */
const onScreen = (r) => r.top > -1 && r.bottom < globalThis.innerHeight + 1;
/** The toast's own `bottom`, read again only when the screen's size changed: to read it, what was set is taken away. */
function restBottom() {
  if (rest?.at !== screenSize()) {
    const set = host.style.bottom;
    host.style.removeProperty("bottom");
    rest = { at: screenSize(), px: Number.parseFloat(getComputedStyle(host).bottom) };
    host.style.bottom = set;
  }
  return rest.px;
}
/** `first`: it has just been put where it shows. */
function keepOff(first = false) {
  const dlg = host.closest?.("dialog");
  if (dlg) keepOffWindow(dlg, first);
  else keepOffBars();
}
/**
 * In an open window the toast keeps off what a person presses there: a tap meant for «Pause» would open what the toast is
 * about, and close the window with nothing done. It stands at the bottom of the screen, mostly outside the window; where
 * that lies on something, in the lowest place that lies on nothing, below the window, in it or above it. With none left it
 * lies on as little as there can be, first of the window's × (CLOSE), then of its bars, its buttons, its CHOICES, the field
 * being typed in, and what it says; a window that scrolls shows its words again at a turn, so there it only keeps low.
 * Once there it stays, unless it is no longer whole on the screen, or the × or a bar gets under it, or something else that
 * is pressed once the scroll has come to rest; and where it must lie on something, until one of these has moved.
 */
function keepOffWindow(dlg, first) {
  const box = dlg.getBoundingClientRect();
  const body = dlg.querySelector(".dlg-body");
  const view = body?.getBoundingClientRect() ?? box;
  // What shows of each: the body scrolls under the window's head.
  const boxes = (els) =>
    [...els].flatMap((el) => {
      // Nor what a closed fold holds, which has a box all the same.
      if (host.contains(el) || el.checkVisibility?.() === false) return [];
      const r = el.getBoundingClientRect();
      const within = body?.contains(el) ? view : box;
      const [left, right] = [Math.max(r.left, within.left), Math.min(r.right, within.right)];
      const [top, bottom] = [Math.max(r.top, within.top), Math.min(r.bottom, within.bottom)];
      // Not a text for screen readers only, one pixel large.
      return right - left > 1 && bottom - top > 1 ? [{ left, right, top, bottom }] : [];
    });
  const covered = (at, list) => list.reduce((sum, b) => sum + Math.max(0, Math.min(at.right, b.right) - Math.max(at.left, b.left)) * Math.max(0, Math.min(at.bottom, b.bottom) - Math.max(at.top, b.top)), 0);
  const [close, bars, pressed, choices] = [CLOSE, BARS, PRESSED, CHOICES].map((what) => boxes([...dlg.querySelectorAll(what)].filter((el) => !el.closest(LISTED))));
  const now = host.getBoundingClientRect();
  const scrolls = performance.now() - scrolledAt < SCROLL_REST_MS;
  if (!first && onScreen(now) && !covered(now, close) && !covered(now, bars) && (scrolls || !(covered(now, pressed) || covered(now, choices)))) return;
  const around = JSON.stringify([screenSize(), now.height, close, bars, pressed, choices]);
  if (!first && around === placedFor) return;
  placedFor = around;
  // Where its own place is, worked out from where it stands: nothing is written unless it moves.
  const [set, px] = [Number.parseFloat(host.style.bottom), restBottom()];
  const own = { left: now.left, right: now.right, height: now.height, bottom: now.bottom + (set - px || 0) };
  const typed = boxes([document.activeElement].filter((el) => dlg.contains(el) && el.matches("input, textarea, select")));
  const says = (el) => el.matches("input, textarea, select, img, svg") || [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim());
  const words = body && body.scrollHeight > body.clientHeight + 1 ? [] : boxes([...dlg.querySelectorAll("*")].filter(says));
  const all = [close, bars, pressed, choices, typed, words];
  const places = [own.bottom, box.top - ABOVE_BAR, ...all.flat().flatMap((b) => [b.top - ABOVE_BAR, b.bottom + ABOVE_BAR + own.height])]
    .filter((y) => y <= own.bottom && y >= own.height)
    .sort((a, b) => b - a)
    .map((y) => ({ y, on: all.map((list) => Math.round(covered({ left: own.left, right: own.right, top: y - own.height, bottom: y }, list))) }));
  // The least on the first of them, the ×, then bars…; of two alike, the lower one.
  const least = (a, b) => {
    const i = a.on.findIndex((n, k) => n !== b.on[k]);
    return i >= 0 && b.on[i] < a.on[i] ? b : a;
  };
  const next = px + own.bottom - (places.length ? places.reduce(least).y : own.bottom);
  if (Number.isFinite(next)) host.style.bottom = `${next}px`;
}
/**
 * On a page the toast covers no bar (BARS): where it would, it goes to the lowest place over none, its own (admin.css) or
 * above a bar; in an open request, one that leaves in sight the newest message, the one being answered, and its head too,
 * where there is one (on a phone with its keyboard open there is not: over the head's button, not over the message). It moves
 * for nothing else, but a screen that got too short for where it stands.
 */
function keepOffBars() {
  const over = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  const shown = (what) => [...(host.parentNode?.querySelectorAll(what) ?? [])].filter((el) => !el.closest(".pending"));
  const boxes = (els) => els.map((el) => el.getBoundingClientRect()).filter((r) => r.height);
  const [bars, picker] = [boxes(shown(BARS)), boxes(shown(PICKER))];
  const now = host.getBoundingClientRect();
  const lost = !onScreen(now) && placedFor !== screenSize();
  if (!lost && ![...bars, ...picker].some((b) => over(now, b))) return;
  placedFor = screenSize();
  host.style.removeProperty("bottom");
  const own = host.getBoundingClientRect();
  const lowest = (clear) =>
    [own.bottom, ...clear.map((b) => b.top - ABOVE_BAR).filter((y) => y < own.bottom)]
      .sort((a, b) => b - a)
      .find((y) => y >= own.height && !clear.some((b) => over({ left: own.left, right: own.right, top: y - own.height, bottom: y }, b)));
  const request = boxes([...shown(".ib-thread .ib-msg").slice(-1), ...shown(".ib-head")]);
  hold(own.bottom - (lowest([...bars, ...picker, ...request]) ?? lowest([...bars, ...picker]) ?? lowest(bars) ?? own.bottom));
}
/** The message shown names what it is about: it stays when a form is changed or another page opens. */
const stays = () => !!(shown?.options.action || shown?.options.until);
function later(ms) {
  clearTimeout(hideTimer);
  const until = shown?.options.until;
  if (until === "closed" || (until === "seen" && document.hidden)) return;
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
  const [gone, again] = [shown, aside ?? kept.pop()];
  shown = aside = null;
  gone?.options.onGone?.();
  // Read out once: when it came, if it was shown then.
  if (again) toast(again.text, { ...again.options, quiet: !again.unread });
}
// Someone else signs in, or nobody: nothing said to the one before stays.
onIdentityChange(() => {
  aside?.options.onGone();
  aside = null;
  kept = [];
  hide();
});
/**
 * The person goes to another page: a message of the page they leave goes with it, as «Saved.» would read as the next
 * page's. One with a button names what it is about, and stays.
 */
export function leaveToast() {
  if (host && !host.hidden && !stays()) hide();
}
/** What a message says is over (another view of the same window, the next step of what it was about): it goes, with its button. An alert stays, and what waits until it is closed or seen. */
export function dropToast() {
  if (host && !host.hidden && !shown?.options.onGone && !shown?.options.until) hide();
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
