/**
 * Where the person is on the page, for what is drawn by itself: a press on its way, a hand at a list, and the line they
 * are reading, which stays where it is on the screen whatever comes in above it. As the classic console's lib/live.js.
 */

/** Pressed with a finger last (until the mouse or the keyboard is used), and until when the finger counts as there. */
let finger = false;
let fingerUntil = 0;
/** A finger is taken for gone after this long, when nothing says that it was lifted. */
const FINGER_MS = 10_000;
/** A finger just lifted: the press it ends, and the next one, still mean what they saw. */
const LIFTED_MS = 600;
/** A mouse button is down since (0: none); a press on a scroll bar never says that it ended. */
let downSince = 0;
const PRESS_MS = 2_000;
/** The mouse moved last. */
let movedAt = 0;

if (typeof document !== "undefined") {
  const on = <K extends keyof DocumentEventMap>(type: K, fn: (e: DocumentEventMap[K]) => void) => document.addEventListener(type, fn, { capture: true, passive: true });
  on("pointerdown", (e) => {
    finger = e.pointerType === "touch";
    fingerUntil = finger ? Date.now() + FINGER_MS : 0;
    downSince = finger ? 0 : Date.now();
  });
  const up = () => {
    fingerUntil = finger ? Date.now() + LIFTED_MS : 0;
    downSince = 0;
  };
  on("pointerup", up);
  on("pointercancel", up);
  on("pointermove", (e) => {
    if (e.pointerType === "touch") return;
    finger = false;
    movedAt = Date.now();
    if (!e.buttons) downSince = 0;
  });
  on("keydown", () => void (finger = false));
}

/** A press is on its way, wherever: nothing is drawn, for what is under it must be the same when it ends. */
export const pressing = (): boolean => (finger ? Date.now() < fingerUntil : Date.now() - downSince < PRESS_MS);

/** The mouse is on its way to something to press: it moved in the last moments and is over a link or a button. */
export const aiming = (): boolean => !finger && Date.now() - movedAt < 1_500 && document.querySelector("main :is(a, button):hover") !== null;

/** A window is open over the page. */
export const windowOpen = (): boolean => document.querySelector('[role="dialog"], [role="alertdialog"]') !== null;

/**
 * Someone is at `box`: the pointer over it or the focus in it, however long, a finger on it, words of it selected, the
 * menu of a row open, or the page scrolled past its top. Its rows stay where they are then. (What a finger leaves
 * behind, the focus and the look of a pointer over it, does not count.)
 */
export function handAt(box: HTMLElement): boolean {
  const chosen = getSelection();
  return (
    box.getBoundingClientRect().top < 0 ||
    (finger ? Date.now() < fingerUntil : box.matches(":hover") || box.contains(document.activeElement)) ||
    (!!chosen && !chosen.isCollapsed && box.contains(chosen.anchorNode)) ||
    box.querySelector('[aria-haspopup][aria-expanded="true"]') !== null
  );
}

/** Scroll anchoring is off while somebody holds a line in what scrolls: how many do, and what it was before them. */
const holding = new Map<HTMLElement, { n: number; was: string }>();
/** What was held is drawn within this; else it was never drawn (the page was left), and is let go. */
const HOLD_MS = 1_000;
function anchoringOff(scroller: HTMLElement): () => void {
  const held = holding.get(scroller) ?? { n: 0, was: scroller.style.overflowAnchor };
  held.n++;
  holding.set(scroller, held);
  scroller.style.overflowAnchor = "none";
  let over = false;
  const back = () => {
    clearTimeout(timer);
    if (over) return;
    over = true;
    if (--held.n) return;
    holding.delete(scroller);
    scroller.style.overflowAnchor = held.was;
  };
  const timer = setTimeout(back, HOLD_MS);
  return back;
}

/** What scrolls, and how far it is: a window's own box, or the page. */
const scrolls = (box: HTMLElement | null): HTMLElement => box ?? (document.scrollingElement as HTMLElement | null) ?? document.documentElement;

/**
 * Remembers the first of `items` in sight below `top` (px from the top of what scrolls) and where it is. What it returns
 * puts it back there, once the change is drawn, before it is painted. Browsers do this in part (scroll anchoring, not at the top of
 * the page and not all of them): it is off meanwhile, so nothing is put back twice.
 */
export function holdLine(box: HTMLElement | null, items: Iterable<HTMLElement>, top = 0): () => void {
  const scroller = scrolls(box);
  const edge = () => (box ? box.getBoundingClientRect().top : 0);
  if (scroller.scrollTop <= 0) return () => undefined;
  let line: HTMLElement | null = null;
  for (const el of items) {
    const at = el.getBoundingClientRect();
    if (!at.height || at.bottom <= edge() + top) continue;
    line = el;
    break;
  }
  if (!line) return () => undefined;
  const held = line;
  /** Its place in what scrolls: the person may scroll meanwhile. */
  const place = () => held.getBoundingClientRect().top - edge() + scroller.scrollTop;
  const before = place();
  const anchoringBack = anchoringOff(scroller);
  return () =>
    void requestAnimationFrame(() => {
      if (held.isConnected) {
        const moved = place() - before;
        if (Math.abs(moved) >= 1) scroller.scrollTop += moved;
      }
      requestAnimationFrame(anchoringBack);
    });
}
