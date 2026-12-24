/**
 * The full-screen panel follows the part of the page the visitor sees (1.0.55). With a phone's keyboard open, Safari on
 * iOS and Chrome on Android (since 108) shrink only the visual viewport, not the window: a panel the size of the window
 * would keep its message box under the keyboard or let the browser push its header off the top. While the panel is
 * full screen and open, its top and height follow `window.visualViewport` (CSS in styles/across.ts: --ga-vv-top,
 * --ga-vv-height, .ga-vv; no height animation there, so the new height holds at once), and a conversation read to its
 * end stays at its end. A zoomed page (pinch), a panel not full screen and a viewport as tall as the window are left
 * alone: Safari can keep reporting an offset after the keyboard has gone, so the offset counts only while the viewport
 * is shorter, and never more than the room it lost. The keyboard closing (the box losing focus) and a turned phone
 * (the window's size) are looked at again, Safari's late figures a moment later too.
 */
import { scrollAt, zoomOf } from "./dom.js";

/** Under this height (px) the full-screen panel is short whatever it holds (a landscape phone with its keyboard open). */
export const SHORT_PANEL = 320;
/** Lines of the conversation that stay in view before the lines above the message box fold. */
const KEEP_LINES = 2;

/**
 * The panel short of room (1.0.55): `ga-short` folds the line of a request waiting for a person and an error to one
 * line each and lets the footer scroll down to its message box (styles/across.ts), so the box and the send button stay
 * in the panel. Full screen, the panel is short under SHORT_PANEL whatever it holds. Any panel that is not part of the
 * page (full screen or floating) is short too when what it holds at full size leaves the conversation less than
 * KEEP_LINES lines: the header, those lines, and the footer (at its smallest full screen, where it scrolls; whole in the
 * floating panel). Measured, so larger text, a longer waiting text or an error fold it sooner. The panel is always
 * measured at full size, the class taken off and put back in the same task (nothing is drawn in between, and the
 * boxes keep where they were scrolled), or folding would undo itself. Sizes that change are measured in the next frame,
 * not in the observer: a size changed there is a loop the host page's error log would show.
 */
export function watchRoom(panel: HTMLElement, body: () => HTMLElement | null, full: () => boolean): { check: () => void; stop: () => void } {
  const px = (v: string) => parseFloat(v) || 0;
  /** The height (px) the panel needs at full size for the conversation to keep its lines. */
  const need = () => {
    const b = body();
    let sum = 0;
    for (const c of panel.children) {
      const s = getComputedStyle(c);
      if (s.display === "none" || s.position === "absolute" || s.position === "fixed") continue;
      if (c === b) sum += KEEP_LINES * (px(s.lineHeight) || px(s.fontSize) * 1.5) + px(s.paddingTop) + px(s.paddingBottom);
      else if (full() && c.classList.contains("ga-footer")) sum += (c.querySelector<HTMLElement>(".ga-composer")?.offsetHeight ?? 0) + px(s.paddingTop) + px(s.paddingBottom);
      else sum += (c as HTMLElement).offsetHeight + px(s.marginTop) + px(s.marginBottom);
    }
    return sum;
  };
  const check = () => {
    // Not laid out (no layout at all, as in a test document): nothing to measure.
    if (!panel.clientHeight) {
      panel.classList.remove("ga-short");
      return;
    }
    if (full() && panel.offsetHeight < SHORT_PANEL) {
      panel.classList.add("ga-short");
      return;
    }
    const was = panel.classList.contains("ga-short");
    const kept = was ? [...panel.children].map((c) => [c as HTMLElement, c.scrollTop] as const) : [];
    panel.classList.remove("ga-short");
    const short = need() > panel.clientHeight + 0.5;
    panel.classList.toggle("ga-short", short);
    if (short) for (const [c, top] of kept) if (c.scrollTop !== top) scrollAt(c, top);
  };
  let frame = 0;
  const later = () => {
    if (!frame) frame = requestAnimationFrame(() => {
      frame = 0;
      check();
    });
  };
  // The panel's height, and everything in it but the conversation, which takes what is left.
  const watch = typeof ResizeObserver === "function" ? new ResizeObserver(later) : null;
  if (watch) {
    watch.observe(panel);
    for (const c of panel.children) if (c !== body()) watch.observe(c);
    const row = panel.querySelector(".ga-composer");
    if (row) watch.observe(row);
  }
  check();
  return {
    check,
    stop: () => {
      watch?.disconnect();
      cancelAnimationFrame(frame);
      panel.classList.remove("ga-short");
    },
  };
}

/** `fold` measures the room again once the panel has its new height (watchRoom). */
export function fitViewport(panel: HTMLElement, body: () => HTMLElement | null, full: () => boolean, fold: () => void = () => {}): () => void {
  const vv = window.visualViewport;
  if (!vv) return () => {};
  let frame = 0;
  let settle = 0;
  let late = 0;
  // Each measurement and each event counts up: a correction left from an earlier one does nothing.
  let generation = 0;
  // The host page's CSS zoom (1.0.58), by which the window's sizes are divided in the panel (styles/panel.ts --ga-vh); also
  // when the page changes it with the chat open (its body then has another size).
  const zoom = () => {
    const z = zoomOf(panel);
    if (z !== 1) panel.style.setProperty("--ga-zoom", `${z}`);
    else panel.style.removeProperty("--ga-zoom");
    return z;
  };
  const page = typeof ResizeObserver === "function" ? new ResizeObserver(zoom) : null;
  page?.observe(document.body);
  // The height the panel was given (px), null while it has the window's.
  let fitted: number | null = null;
  const clear = () => {
    fitted = null;
    panel.classList.remove("ga-vv");
    panel.style.removeProperty("--ga-vv-top");
    panel.style.removeProperty("--ga-vv-height");
  };
  // At once: the last message stays where it was.
  const toEnd = (b: HTMLElement) => scrollAt(b, b.scrollHeight);
  // A newer event or measurement: the correction still waiting for its frame is for the one before.
  const supersede = () => {
    generation++;
    cancelAnimationFrame(settle);
    settle = 0;
  };
  const apply = () => {
    frame = 0;
    supersede();
    const z = zoom();
    const lost = window.innerHeight - vv.height;
    // Only the keyboard (or the browser's own bars) took room: at the page's normal scale, shorter than the window.
    const fit = full() && Math.abs(vv.scale - 1) < 0.01 && lost > 1;
    const top = `${Math.min(Math.max(0, vv.offsetTop), lost) / z}px`;
    // The same height as before (the page scrolled under the keyboard, a check that finds nothing new): at most the
    // top moves, and the conversation stays where the visitor has it.
    if (fit ? fitted !== null && Math.abs(vv.height - fitted) < 1 : fitted === null) {
      if (fit) panel.style.setProperty("--ga-vv-top", top);
      return;
    }
    const b = body();
    const atEnd = !!b && b.scrollHeight - b.scrollTop - b.clientHeight < 8;
    if (fit) {
      panel.style.setProperty("--ga-vv-top", top);
      panel.style.setProperty("--ga-vv-height", `${vv.height / z}px`);
      panel.classList.add("ga-vv");
      fitted = vv.height;
    } else clear();
    // With its new height, whether the lines above the message box fold.
    fold();
    if (!atEnd || !b) return;
    toEnd(b);
    // Once more after the layout has settled (the notice folding, a late reflow), unless the visitor has scrolled up
    // since (content that grew leaves the position where it was, scrolling up by any amount makes it smaller) or a
    // newer event came.
    const pinned = b.scrollTop;
    const mine = generation;
    settle = requestAnimationFrame(() => {
      settle = 0;
      if (mine === generation && b.scrollTop >= pinned) toEnd(b);
    });
  };
  const later = () => {
    supersede();
    if (!frame) frame = requestAnimationFrame(apply);
  };
  // The keyboard closing (the focus leaving the panel, not moving inside it) and a turned phone, again a moment later.
  const dismissed = (e: Event) => {
    if (e instanceof FocusEvent && e.relatedTarget instanceof Node && panel.contains(e.relatedTarget)) return;
    later();
    clearTimeout(late);
    late = window.setTimeout(later, 400);
  };
  vv.addEventListener("resize", later);
  vv.addEventListener("scroll", later);
  window.addEventListener("resize", dismissed);
  panel.addEventListener("focusout", dismissed);
  apply();
  return () => {
    page?.disconnect();
    cancelAnimationFrame(frame);
    cancelAnimationFrame(settle);
    clearTimeout(late);
    vv.removeEventListener("resize", later);
    vv.removeEventListener("scroll", later);
    window.removeEventListener("resize", dismissed);
    panel.removeEventListener("focusout", dismissed);
    clear();
  };
}
