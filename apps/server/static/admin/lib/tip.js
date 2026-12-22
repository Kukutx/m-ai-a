// ------------------------------------------------------------------ the name over a button that is only an icon
// One for the whole console, as Base UI's and Radix's tooltips behave: it waits a moment under the pointer, shows at once
// on the button beside it and on keyboard focus, and goes with Escape, a press, a scroll or once the pointer has left both
// the button and it (WCAG 1.4.13). In the top layer, so a table that scrolls or a dialog never cuts it. It repeats the
// button's accessible name for the eyes (aria-hidden); a finger never sees it, so no word may be only here.

/** Before the first one shows; within `NEXT` of the last one the next shows at once; `LEAVE`: time to reach it. */
const WAIT = 400;
const NEXT = 400;
const LEAVE = 120;
/** The room between it and its button, and from the window's edges. */
const GAP = 6;
const EDGE = 8;

const WITH_TIP = ".row-act,.icon-btn,[data-tip]";

let tip = null;
let owner = null;
let timer = 0;
let watch = 0;
let closedAt = Number.NEGATIVE_INFINITY;

/** What the tip of `el` says. The browser's own tip (`title`) gives way to it, and stays the name where there is no other. */
function textOf(el) {
  if (el.title) {
    if (!el.hasAttribute("aria-label") && !el.textContent.trim()) el.setAttribute("aria-label", el.title);
    el.dataset.tip = el.title;
    el.removeAttribute("title");
  }
  return el.dataset.tip || el.querySelector(".row-act-name")?.textContent || "";
}

/** Over its button and centred on it, under it where there is no room above, whole within the window. */
function place(el) {
  const r = el.getBoundingClientRect();
  const m = tip.getBoundingClientRect();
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
  const text = el.isConnected && el.getAttribute("aria-expanded") !== "true" ? textOf(el) : "";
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
  watch = setInterval(() => (!el.isConnected || !el.checkVisibility() || el.getAttribute("aria-expanded") === "true") && hide(), 150);
}

/** Starts it, once for the page. */
export function startTips() {
  const later = (run, ms) => {
    clearTimeout(timer);
    timer = setTimeout(run, ms);
  };
  document.addEventListener(
    "pointerover",
    (e) => {
      if (e.pointerType === "touch" || !(e.target instanceof Element)) return;
      if (tip?.contains(e.target)) return clearTimeout(timer);
      const el = e.target.closest(WITH_TIP);
      if (el && el === owner) return clearTimeout(timer);
      // Nothing to press here: the tip goes, unless the pointer is on its way to it.
      if (!el) return owner ? later(hide, LEAVE) : clearTimeout(timer);
      // Read now, before the browser shows its own.
      if (!textOf(el)) return owner ? later(hide, LEAVE) : undefined;
      if (owner || performance.now() - closedAt < NEXT) show(el);
      else later(() => show(el), WAIT);
    },
    { passive: true },
  );
  document.documentElement.addEventListener("pointerleave", () => (owner ? later(hide, LEAVE) : clearTimeout(timer)));
  document.addEventListener("pointerdown", hide, { capture: true, passive: true });
  document.addEventListener("focusin", (e) => {
    const el = e.target instanceof Element ? e.target.closest(WITH_TIP) : null;
    if (el?.matches(":focus-visible")) show(el);
    else if (owner && !owner.matches(":hover")) hide();
  });
  document.addEventListener("focusout", (e) => e.target === owner && hide());
  document.addEventListener("keydown", (e) => e.key === "Escape" && hide(), { capture: true });
  addEventListener("scroll", hide, { capture: true, passive: true });
  addEventListener("resize", hide);
}
