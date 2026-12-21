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
/** Under this height (px) the full-screen panel is short (a landscape phone with its keyboard open): `ga-short`. */
export const SHORT_PANEL = 320;

export function fitViewport(panel: HTMLElement, body: () => HTMLElement | null, full: () => boolean): () => void {
  const vv = window.visualViewport;
  if (!vv) return () => {};
  let frame = 0;
  let settle = 0;
  let late = 0;
  // Each measurement and each event counts up: a correction left from an earlier one does nothing.
  let generation = 0;
  // The height the panel was given (px), null while it has the window's.
  let fitted: number | null = null;
  const clear = () => {
    fitted = null;
    panel.classList.remove("ga-vv");
    panel.style.removeProperty("--ga-vv-top");
    panel.style.removeProperty("--ga-vv-height");
  };
  const toEnd = (b: HTMLElement) => {
    // At once, not with the conversation's smooth scrolling: the last message stays where it was. scrollTop with the
    // style, not scrollTo({ behavior: "instant" }): browsers before 2023 refuse that value with a TypeError.
    const smooth = b.style.scrollBehavior;
    b.style.scrollBehavior = "auto";
    b.scrollTop = b.scrollHeight;
    b.style.scrollBehavior = smooth;
  };
  // A newer event or measurement: the correction still waiting for its frame is for the one before.
  const supersede = () => {
    generation++;
    cancelAnimationFrame(settle);
    settle = 0;
  };
  const apply = () => {
    frame = 0;
    supersede();
    const lost = window.innerHeight - vv.height;
    // Only the keyboard (or the browser's own bars) took room: at the page's normal scale, shorter than the window.
    const fit = full() && Math.abs(vv.scale - 1) < 0.01 && lost > 1;
    const top = `${Math.min(Math.max(0, vv.offsetTop), lost)}px`;
    // Short: the waiting and error lines fold to one, so the message box keeps its row (styles/across.ts).
    panel.classList.toggle("ga-short", full() && (fit ? vv.height : window.innerHeight) < SHORT_PANEL);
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
      panel.style.setProperty("--ga-vv-height", `${vv.height}px`);
      panel.classList.add("ga-vv");
      fitted = vv.height;
    } else clear();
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
    cancelAnimationFrame(frame);
    cancelAnimationFrame(settle);
    clearTimeout(late);
    vv.removeEventListener("resize", later);
    vv.removeEventListener("scroll", later);
    window.removeEventListener("resize", dismissed);
    panel.removeEventListener("focusout", dismissed);
    clear();
    panel.classList.remove("ga-short");
  };
}
