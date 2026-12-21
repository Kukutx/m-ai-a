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
export function fitViewport(panel: HTMLElement, body: () => HTMLElement | null, full: () => boolean): () => void {
  const vv = window.visualViewport;
  if (!vv) return () => {};
  let frame = 0;
  let settle = 0;
  let late = 0;
  let fitted = false;
  const clear = () => {
    fitted = false;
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
  const apply = () => {
    frame = 0;
    const lost = window.innerHeight - vv.height;
    // Only the keyboard (or the browser's own bars) took room: at the page's normal scale, shorter than the window.
    const fit = full() && Math.abs(vv.scale - 1) < 0.01 && lost > 1;
    // Nothing to keep in place unless the panel's height changes now: on and off, or a new size while on.
    if (!fit && !fitted) return;
    const b = body();
    const atEnd = !!b && b.scrollHeight - b.scrollTop - b.clientHeight < 8;
    if (fit) {
      panel.style.setProperty("--ga-vv-top", `${Math.min(Math.max(0, vv.offsetTop), lost)}px`);
      panel.style.setProperty("--ga-vv-height", `${vv.height}px`);
      panel.classList.add("ga-vv");
      fitted = true;
    } else clear();
    if (!atEnd || !b) return;
    toEnd(b);
    // Once more after the layout has settled (the notice folding, a late reflow).
    cancelAnimationFrame(settle);
    settle = requestAnimationFrame(() => {
      settle = 0;
      toEnd(b);
    });
  };
  const later = () => {
    if (!frame) frame = requestAnimationFrame(apply);
  };
  const dismissed = () => {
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
  };
}
