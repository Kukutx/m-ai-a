// ------------------------------------------------------------------ a row that scrolls sideways
// The side with more of the row fades out (admin.css .edge-fade), so nothing is cut without showing that the row goes
// on, and the chosen item is scrolled into sight, clear of the fade. A row that fits, or that wraps on another screen,
// stays as it is.

/** The fade's width in pixels (admin.css --edge-fade). */
const FADE = 40;

/** Gives `row` its fade; `chosen`: what marks the item to keep in sight (the last one shown, when several are). */
export function edgeFade(row, chosen = '[aria-selected="true"], [aria-current]:not([aria-current="false"])') {
  row.classList.add("edge-fade");
  const edges = () => {
    const end = row.scrollWidth - row.clientWidth;
    row.classList.toggle("more-start", end > 1 && row.scrollLeft > 1);
    row.classList.toggle("more-end", end > 1 && row.scrollLeft < end - 1);
  };
  const show = () => {
    const item = [...row.querySelectorAll(chosen)].findLast((el) => el.getClientRects().length);
    if (!item || row.scrollWidth <= row.clientWidth) return;
    const box = row.getBoundingClientRect();
    const at = item.getBoundingClientRect();
    if (at.right > box.right - FADE) row.scrollLeft += at.right - box.right + FADE;
    else if (at.left < box.left + FADE) row.scrollLeft -= box.left + FADE - at.left;
  };
  // The chosen item only when the row is drawn or its width changes: a count that grows must not move a row that the
  // person has scrolled.
  let width = 0;
  const watch = new ResizeObserver(() => {
    if (row.clientWidth !== width) {
      width = row.clientWidth;
      show();
    }
    edges();
  });
  for (const el of [row, ...row.children]) watch.observe(el);
  row.addEventListener("scroll", edges, { passive: true });
  return row;
}
