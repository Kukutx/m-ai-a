// The side menu is one piece: the pages, «Help» and the account follow one another, and nothing in it scrolls by itself. One
// taller than the window moves with the page: down until its foot is at the window's bottom, up until its first entry is at
// the window's top, and there it stays. The browser holds it at both (position: sticky, look.css); between the two it stays
// in its column. What is set here is never seen: where the page's next turn finds the menu in its column (--side-at), noted
// while it is held. The browser is ahead of this script, so while the page moves the place noted is short of the edge, by as
// much as the page is fast: a sudden turn holds the menu that much longer, and does not make it jump. Once the page rests,
// it is exact.
// packages/ui/src/lib/moving-menu.ts is the new console's copy.
// The phone's drawer scrolls by itself, with a shade while there is more of it below (data-more).
/** The page rests, where the browser does not say so (scrollend): ms without a scroll. */
const REST = 200;
/** An entry the keyboard reached while the page moved is looked at again until this long after: ms. */
const SETTLED = 350;
/** The blank under the account card. */
const BLANK = 8;

const drawer = (menu) => getComputedStyle(menu).position === "fixed";

/** Brings the page open now into sight in the drawer, clear of its shade. */
export function showCurrent() {
  const menu = document.querySelector(".side");
  const el = menu?.querySelector(".nav [aria-current=page]");
  if (!el || !drawer(menu)) return;
  const at = el.getBoundingClientRect();
  const box = menu.getBoundingClientRect();
  const shade = 24;
  if (at.top < box.top) menu.scrollTop += at.top - box.top - shade;
  else if (at.bottom > box.bottom - shade) menu.scrollTop += at.bottom - box.bottom + shade;
}

let stop = null;
/** Watches the menu just drawn. */
export function mountMenu() {
  stop?.abort();
  const menu = document.querySelector(".side");
  const column = menu?.parentElement;
  if (!menu) return;
  stop = new AbortController();
  const on = (target, type, what) => target.addEventListener(type, what, { passive: true, signal: stop.signal });
  let [rest, last, pace, moves, timer] = [0, scrollY, 0, false, 0];
  let [reached, settled] = [null, 0];

  const put = (at) => {
    if (Math.abs(at - rest) < 0.5) return;
    rest = at;
    column.style.setProperty("--side-at", `${at}px`);
  };
  /** Notes where the menu is in its column; `step` is the page's last move, 0 at rest. */
  const note = (step) => {
    // The page's speed, step by step; it fades over a few steps, as the browser may be some ahead when the page turns.
    pace = step && Math.max(Math.abs(step), 0.7 * pace);
    if (!moves) return put(0);
    const [c, { height }, spare] = [column.getBoundingClientRect(), menu.getBoundingClientRect(), 2 * pace];
    let at = rest;
    // Held with its foot at the window's bottom, or with its top at the window's top.
    if (step >= 0) at = Math.max(at, innerHeight - height - c.top - spare);
    if (step <= 0) at = Math.min(at, spare - c.top);
    put(Math.max(0, Math.min(at, c.height - height)));
  };

  const measure = () => {
    if (drawer(menu)) {
      moves = false;
      column.removeAttribute("data-moves");
      menu.toggleAttribute("data-more", menu.scrollTop + menu.clientHeight < menu.scrollHeight - BLANK - 1);
      return;
    }
    const height = menu.getBoundingClientRect().height;
    moves = height > innerHeight + 0.5;
    column.style.setProperty("--side-h", `${height}px`);
    column.toggleAttribute("data-moves", moves);
    note(0);
  };

  on(window, "scroll", () => {
    note(scrollY - last);
    last = scrollY;
    if ("onscrollend" in window) return;
    clearTimeout(timer);
    timer = setTimeout(note, REST, 0);
  });
  on(window, "scrollend", () => {
    note(0);
    inSight();
  });
  // The keyboard on an entry while the page still moves (End, the wheel): the page stops where it is, and the entry comes
  // whole in sight. The browser may have moved the page on meanwhile: looked at again as it comes to rest.
  const inSight = () => {
    if (!reached || document.activeElement !== reached) return;
    const { top, bottom } = reached.getBoundingClientRect();
    if (top >= 0 && bottom <= innerHeight) return;
    note(0);
    reached.scrollIntoView({ block: "nearest", behavior: "instant" });
  };
  on(menu, "focusin", ({ target }) => {
    if (!moves || !target.matches(":focus-visible")) return;
    scrollTo({ top: scrollY, behavior: "instant" });
    note(0);
    target.scrollIntoView({ block: "nearest", behavior: "instant" });
    reached = target;
    clearTimeout(settled);
    settled = setTimeout(() => {
      inSight();
      reached = null;
    }, SETTLED);
  });
  // The person moves the page on themselves: it goes where they take it.
  const letGo = () => void (reached = null);
  for (const type of ["wheel", "touchstart", "pointerdown"]) on(window, type, letGo);
  on(window, "keydown", ({ key }) => key === "Tab" || key === "Shift" || letGo());
  on(window, "resize", measure);
  on(menu, "scroll", measure);
  const sizes = new ResizeObserver(measure);
  for (const part of [menu, ...menu.children]) sizes.observe(part);
  stop.signal.addEventListener("abort", () => (sizes.disconnect(), clearTimeout(timer), clearTimeout(settled)));
  measure();
}
