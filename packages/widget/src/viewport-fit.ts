/**
 * The full-screen panel follows the part of the page the visitor sees (1.0.55). With a phone's keyboard open, Safari on
 * iOS and Chrome on Android (since 108) shrink only the visual viewport, not the window: a panel the size of the window
 * would keep its message box under the keyboard or let the browser push its header off the top. While the panel is
 * full screen and open, its top and height follow `window.visualViewport` (CSS in styles/across.ts: --ga-vv-top,
 * --ga-vv-height, .ga-vv), and a conversation read to its end stays at its end. A zoomed page (pinch) is left alone.
 */
export function fitViewport(panel: HTMLElement, body: () => HTMLElement | null, full: () => boolean): () => void {
  const vv = window.visualViewport;
  if (!vv) return () => {};
  let frame = 0;
  const clear = () => {
    panel.classList.remove("ga-vv");
    panel.style.removeProperty("--ga-vv-top");
    panel.style.removeProperty("--ga-vv-height");
  };
  const apply = () => {
    frame = 0;
    const b = body();
    const atEnd = !!b && b.scrollHeight - b.scrollTop - b.clientHeight < 8;
    // Only the keyboard (or the browser's own bars) took room: at the page's normal scale, smaller than the window.
    if (full() && Math.abs(vv.scale - 1) < 0.01 && (vv.height < window.innerHeight - 1 || vv.offsetTop > 0)) {
      panel.style.setProperty("--ga-vv-top", `${Math.max(0, vv.offsetTop)}px`);
      panel.style.setProperty("--ga-vv-height", `${vv.height}px`);
      panel.classList.add("ga-vv");
    } else clear();
    // scrollTop, not scrollTo({ behavior: "instant" }): browsers before 2023 refuse that value with a TypeError.
    if (atEnd && b) b.scrollTop = b.scrollHeight;
  };
  const later = () => {
    if (!frame) frame = requestAnimationFrame(apply);
  };
  vv.addEventListener("resize", later);
  vv.addEventListener("scroll", later);
  apply();
  return () => {
    cancelAnimationFrame(frame);
    vv.removeEventListener("resize", later);
    vv.removeEventListener("scroll", later);
    clear();
  };
}
