// The side menu is one piece: the pages, «Help» and the account follow one another, and nothing in it scrolls by itself. One
// taller than the window moves with the page: down until its foot is at the window's bottom, up until its first entry is at
// the window's top, and there it stays. The browser holds it at both (position: sticky, look.css); between the two it stays
// in its column. What is set here is never seen: where the page's next turn finds the menu in its column (--side-at), noted
// while it is held. A menu that folds to its icons or opens (side.js) goes straight from its place to the next. The browser
// is ahead of this script, so while the page moves the place noted is short of the edge, by as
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
/** On its way the menu has another height in every frame: none for this long, and it has arrived: ms. */
const TURNED = 200;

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

/** What `read` finds once all that moves in `el` has come to its end. */
export function atEnd(el, read) {
  const all = el.getAnimations({ subtree: true }).map((a) => ({ a, at: a.currentTime, end: a.effect.getComputedTiming().endTime }));
  const going = all.filter(({ at, end }) => at !== null && Number.isFinite(end));
  for (const { a, end } of going) a.currentTime = end;
  const found = read();
  for (const { a, at } of going) a.currentTime = at;
  return found;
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
  /** Its height and width when last measured, and where it was then in the window: its top, and its column's end. */
  let [high, wide, seen] = [0, 0, { top: 0, end: 0 }];
  /** Its way from one form to the other: heights, and where its top is in the window. `over`: it is there, or back; the page beside it may still be moved. */
  let [way, turned] = [null, 0];

  const write = (name, px) => Number.isFinite(px) && column.style.setProperty(name, `${px}px`);
  const put = (at, least = 0.5) => {
    if (!Number.isFinite(at) || Math.abs(at - rest) < least) return;
    rest = at;
    write("--side-at", at);
  };
  /** Where the top of the menu is in the window, this tall: between its foot at the window's bottom and its top at the window's top, and never over its column. */
  const held = (tall, at, c) => {
    const foot = innerHeight - tall;
    return Math.max(c.top, foot < 0 ? Math.min(0, Math.max(foot, at)) : foot);
  };
  const look = (c = column.getBoundingClientRect()) => void (seen = { top: held(high, c.top + rest, c), end: c.bottom });
  /** Notes where the menu is in its column; `step` is the page's last move, 0 at rest. */
  const note = (step) => {
    if (way) return;
    // The page's speed, step by step; it fades over a few steps, as the browser may be some ahead when the page turns.
    pace = step && Math.max(Math.abs(step), 0.7 * pace);
    const [c, { height }, spare] = [column.getBoundingClientRect(), menu.getBoundingClientRect(), 2 * pace];
    let at = rest;
    // Held with its foot at the window's bottom, or with its top at the window's top.
    if (step >= 0) at = Math.max(at, innerHeight - height - c.top - spare);
    if (step <= 0) at = Math.min(at, spare - c.top);
    put(moves ? Math.max(0, Math.min(at, c.height - height)) : 0);
    look(c);
  };

  /**
   * As the menu folds or opens its height changes frame by frame: its way from where it was to where it will be. Its entries
   * stay where they are; where the page ends before the whole menu would, its foot stays at the window's bottom. The page
   * beside it gets longer or shorter meanwhile, and the browser may move it to follow: the way begins where the menu was
   * seen last, and what it is decided by is how the page was then; the menu keeps to it in the window.
   * With less motion it is at its end at once, the same way. Only longer or shorter, as with a new name in it, and at once:
   * no way.
   */
  const turn = (height, width) => {
    const changed = high > 0 && Math.abs(height - high) > 0.01;
    // It was there already: another way, from here.
    if (way?.over && changed) way = null;
    const c = column.getBoundingClientRect();
    if (!way && changed) {
      const to = atEnd(menu, () => menu.getBoundingClientRect().height);
      // Called back before it had moved: it has nowhere to go.
      if (Math.abs(to - high) < 0.5 || (Math.abs(to - height) < 0.5 && Math.abs(width - wide) < 0.5)) return;
      const stays = held(to, seen.top, c);
      way = { from: high, to, top: seen.top, end: seen.end < stays + to ? held(to, -Infinity, c) : stays };
    }
    if (!way) return;
    if (changed) {
      clearTimeout(turned);
      turned = setTimeout(arrive, TURNED);
    }
    const top = way.top + (way.end - way.top) * Math.min(1, Math.max(0, (height - way.from) / (way.to - way.from)));
    const at = Math.max(0, Math.min(top - c.top, c.height - height));
    put(at, 0);
    write("--side-top", top);
    seen = { top: c.top + at, end: c.bottom };
    way.over = Math.min(Math.abs(height - way.from), Math.abs(height - way.to)) < 0.05;
  };

  const measure = () => {
    if (drawer(menu)) {
      [high, way] = [0, null];
      moves = false;
      for (const name of ["data-moves", "data-turns"]) column.removeAttribute(name);
      menu.toggleAttribute("data-more", menu.scrollTop + menu.clientHeight < menu.scrollHeight - BLANK - 1);
      return;
    }
    const { height, width } = menu.getBoundingClientRect();
    moves = height > innerHeight + 0.5;
    write("--side-h", height);
    turn(height, width);
    [high, wide] = [height, width];
    // (On its way it may be lower than with its top at the window's, as a menu that fits is beside the frame.)
    column.toggleAttribute("data-moves", moves && !way);
    column.toggleAttribute("data-turns", Boolean(way));
    note(0);
  };
  /** The way is over, or no longer the right one: what was worked out for it goes, and the place is measured afresh. */
  const arrive = () => {
    [way, high] = [null, 0];
    measure();
  };

  on(window, "scroll", () => {
    const step = scrollY - last;
    last = scrollY;
    if (way) return measure();
    note(step);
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
  on(window, "resize", arrive);
  on(menu, "scroll", measure);
  const sizes = new ResizeObserver(measure);
  for (const part of [menu, ...menu.children]) sizes.observe(part);
  // The page gets longer or shorter of its own: after the menu, which begins its way from how it was.
  const page = new ResizeObserver(() => way || look());
  page.observe(column);
  stop.signal.addEventListener("abort", () => (sizes.disconnect(), page.disconnect(), clearTimeout(turned), clearTimeout(timer), clearTimeout(settled)));
  measure();
}
