// ------------------------------------------------------------------ the name over a button that is only an icon
// One for the whole console, as Base UI's and Radix's tooltips behave: it waits a moment under the pointer, shows at once
// on the button beside it and on keyboard focus, and goes with Escape, a press, a scroll or once the pointer has left both
// the button and it (WCAG 1.4.13). It never stands between the pointer and something to press: where it lies over the row
// above, it goes as soon as the pointer is on one of that row's buttons, which shows its own. A finger that stays on the button shows it too, as on Android, and letting go then does
// not press the button. In the top layer, so a table that scrolls or a dialog never cuts it. It repeats the button's
// accessible name for the eyes (aria-hidden).

/** Before the first one shows; within `NEXT` of the last one the next shows at once; `LEAVE`: time to reach it. */
const WAIT = 400;
const NEXT = 400;
const LEAVE = 120;
/** A finger: how long it stays before the name shows (Android's long press), and how long the name stays once it is lifted. */
const HOLD = 500;
const LINGER = 1500;
/** The room between it and its button, and from the window's edges. */
const GAP = 6;
const EDGE = 8;

/** From where it was pressed the pointer has moved once it is this far: px. */
const MOVED = 4;

/** After a button took the focus, the page may scroll to show it: the name goes with it. */
const SCROLLS = 500;

const WITH_TIP = ".row-act,.icon-btn,.help-open,.ib-bell,.ib-pick,.ib-x,.ib-bulk-x,.ib-tool[data-bare],[data-tip],:root[data-side=rail] .side :is(.nav-item,.who)";
/** Its name for a screen reader, where that is not shown: an action's, an entry's of the side menu folded to its icons. */
const NAME = ".row-act-name,.nav-item>span:not(.nav-count)";
/** What a pointer presses. */
const PRESSED = "a[href],button,input,select,textarea,summary,label,[role=button],[role=link],[role=menuitem],[role=tab],[role=option]";

let tip = null;
let owner = null;
let timer = 0;
let watch = 0;
let closedAt = Number.NEGATIVE_INFINITY;
let focusedAt = Number.NEGATIVE_INFINITY;
/** Where the pointer was last: a page that scrolls under a pointer at rest tells of it as if it had come over something. */
let restsAt = "";
/** The button just pressed: its name stays away until the pointer has left it. */
let pressed = null;
/** Where the pointer was last pressed, until it moves from there: what comes under it meanwhile (a menu that folds) has nothing to say. */
let pressedAt = null;
/** What came under it meanwhile: told of once it moves. */
let missed = null;
/** The button a finger is held on whose name shows: its press is not carried out. */
let held = null;

/** What the tip of `el` says. The browser's own tip (`title`) gives way to it, and stays the name where there is no other. */
function textOf(el) {
  if (el.title) {
    if (!el.hasAttribute("aria-label") && !el.textContent.trim()) el.setAttribute("aria-label", el.title);
    el.dataset.tip = el.title;
    el.removeAttribute("title");
  }
  // (On the account card also that the person is away, and that a newer console is there: folded, it has no room for them.)
  const said = el.dataset.tip || el.querySelector(NAME)?.textContent || "";
  const newer = el.querySelector(".update-words>span");
  return said + (el.querySelector(".who-away")?.textContent ?? "") + (newer ? `\n${newer.textContent}` : "");
}

/** What it opened is there, and says more. (The side menu's own button says what it does in both states.) */
const opened = (el) => (el.getAttribute("aria-expanded") === "true" && !el.matches(".side-fold")) || el.matches("[open]>summary");

/**
 * Over its button and centred on it, under it where there is no room above, whole within the window. In the side menu it is
 * beside the menu, over the page: there the entry above is as near as the button.
 */
function place(el) {
  const r = el.getBoundingClientRect();
  const m = tip.getBoundingClientRect();
  const menu = el.closest(".side")?.getBoundingClientRect();
  if (menu) {
    const y = Math.min(Math.max(EDGE, r.top + r.height / 2 - m.height / 2), innerHeight - EDGE - m.height);
    return Object.assign(tip.style, { left: `${Math.round(menu.right + GAP)}px`, top: `${Math.round(y)}px` });
  }
  const width = document.documentElement.getBoundingClientRect().width;
  const x = Math.min(Math.max(EDGE, r.left + r.width / 2 - m.width / 2), Math.max(EDGE, width - EDGE - m.width));
  const above = r.top - GAP - m.height;
  Object.assign(tip.style, { left: `${Math.round(x)}px`, top: `${Math.round(above >= EDGE ? above : r.bottom + GAP)}px` });
}

function hide() {
  clearTimeout(timer);
  timer = 0;
  if (!owner) return;
  owner = null;
  clearInterval(watch);
  closedAt = performance.now();
  if (tip.matches(":popover-open")) tip.hidePopover();
}

function show(el) {
  clearTimeout(timer);
  timer = 0;
  // A button that opened its menu, or went meanwhile, has nothing to say.
  const text = el.isConnected && !opened(el) ? textOf(el) : "";
  if (!text) return hide();
  if (!tip) {
    tip = document.createElement("div");
    tip.className = "tip";
    tip.popover = "manual";
    tip.setAttribute("aria-hidden", "true");
  }
  // Inside the open dialog: what is outside it cannot be pointed at.
  const host = el.closest("dialog") ?? document.body;
  if (tip.parentNode !== host) host.append(tip);
  tip.textContent = text;
  if (!tip.matches(":popover-open")) tip.showPopover();
  owner = el;
  place(el);
  clearInterval(watch);
  // The page was drawn again under it, or the button's menu opened.
  watch = setInterval(() => (!el.isConnected || !el.checkVisibility() || opened(el)) && hide(), 150);
}

/** The pointer is on the name: what it covers there and can be pressed takes over, with its own name at once. */
function giveWay(e) {
  const under = document.elementsFromPoint(e.clientX, e.clientY).find((el) => !tip.contains(el));
  if (!under?.closest(PRESSED)) return false;
  const el = under.closest(WITH_TIP);
  if (el && el !== owner && textOf(el)) show(el);
  else hide();
  return true;
}

/** Starts it, once for the page. */
export function startTips() {
  const later = (run, ms) => {
    clearTimeout(timer);
    timer = setTimeout(run, ms);
  };
  /** The pointer has come over `target`. */
  const over = (e, target) => {
    const at = `${e.clientX},${e.clientY}`;
    const still = at === restsAt;
    restsAt = at;
    // The keyboard's name stays while the pointer rests.
    if (still && owner && owner === document.activeElement) return;
    if (tip?.contains(target)) return giveWay(e) || clearTimeout(timer);
    const el = target.closest(WITH_TIP);
    if (el && el === pressed) return;
    // Read now, before the browser shows its own.
    const said = el && textOf(el);
    if (pressedAt) return void (missed = target);
    pressed = null;
    if (el && el === owner) return clearTimeout(timer);
    // Nothing to press here: the tip goes, unless the pointer is on its way to it.
    if (!el) return owner ? later(hide, LEAVE) : clearTimeout(timer);
    if (!said) return owner ? later(hide, LEAVE) : undefined;
    if (owner || performance.now() - closedAt < NEXT) show(el);
    else later(() => show(el), WAIT);
  };
  document.addEventListener("pointerover", (e) => e.pointerType !== "touch" && e.target instanceof Element && over(e, e.target), { passive: true });
  document.addEventListener(
    "pointermove",
    (e) => {
      if (pressedAt && Math.hypot(e.clientX - pressedAt.x, e.clientY - pressedAt.y) >= MOVED) {
        pressedAt = null;
        if (missed?.isConnected) over(e, missed);
        missed = null;
      }
      restsAt = `${e.clientX},${e.clientY}`;
      if (owner && e.target instanceof Node && tip.contains(e.target)) giveWay(e);
    },
    { passive: true },
  );
  // A finger lifted leaves the page too: its name has its own time (pointerup).
  document.documentElement.addEventListener("pointerleave", (e) => {
    if (e.pointerType === "touch") return;
    if (owner) later(hide, LEAVE);
    else clearTimeout(timer);
  });
  document.addEventListener(
    "pointerdown",
    (e) => {
      hide();
      held = null;
      const on = e.target instanceof Element ? e.target.closest(WITH_TIP) : null;
      pressed = e.pointerType === "touch" ? null : on;
      [pressedAt, missed] = [e.pointerType === "touch" ? null : { x: e.clientX, y: e.clientY }, null];
      const el = e.pointerType === "touch" ? on : null;
      if (el && !el.disabled && textOf(el))
        later(() => {
          show(el);
          held = owner;
        }, HOLD);
    },
    { capture: true, passive: true },
  );
  document.addEventListener(
    "pointerup",
    (e) => {
      if (e.pointerType !== "touch") return;
      if (!held) return clearTimeout(timer);
      later(hide, LINGER);
      // The press follows at once, on some browsers never: a later one (the keyboard's) is a press like any other.
      setTimeout(() => (held = null), 400);
    },
    { capture: true, passive: true },
  );
  // The finger moved on to scroll.
  document.addEventListener("pointercancel", hide, { capture: true, passive: true });
  document.addEventListener(
    "click",
    (e) => {
      const on = held;
      held = null;
      // The keyboard's press: the button may say something else now, or stand elsewhere.
      if (!e.detail) hide();
      if (!on || !(e.target instanceof Node) || !on.contains(e.target)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    { capture: true },
  );
  // The browser's own menu of a long press (it would cancel the press and cover the name).
  document.addEventListener("contextmenu", (e) => e.pointerType === "touch" && e.target instanceof Element && e.target.closest(WITH_TIP) && e.preventDefault(), { capture: true });
  document.addEventListener("focusin", (e) => {
    if (held) return;
    const el = e.target instanceof Element ? e.target.closest(WITH_TIP) : null;
    if (el?.matches(":focus-visible")) {
      focusedAt = performance.now();
      show(el);
    } else if (owner && !owner.matches(":hover")) hide();
  });
  document.addEventListener("focusout", (e) => e.target === owner && hide());
  document.addEventListener("keydown", (e) => e.key === "Escape" && hide(), { capture: true });
  // The page moved to show the button the keyboard came to: the name with it. Any other scroll takes it away.
  addEventListener("scroll", () => (owner && owner === document.activeElement && performance.now() - focusedAt < SCROLLS ? place(owner) : hide()), { capture: true, passive: true });
  addEventListener("resize", hide);
}
