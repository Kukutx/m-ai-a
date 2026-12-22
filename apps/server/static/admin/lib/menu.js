// The side menu is one piece: the pages, «Help» and the account follow one another, and only a menu taller than its box
// scrolls by itself, whole (look.css). On .side: data-scrolls while it is, data-more while there is more of it below than
// the blank under the account card.
const side = () => document.querySelector(".side");
const BLANK = 8;

function measure() {
  const el = side();
  if (!el) return;
  const scrolls = el.scrollHeight > el.clientHeight + 1;
  el.toggleAttribute("data-scrolls", scrolls);
  el.toggleAttribute("data-more", scrolls && el.scrollTop + el.clientHeight < el.scrollHeight - BLANK - 1);
}

/** Brings the page open now into sight in a menu that scrolls, clear of its shade. The page beside it does not move. */
export function showCurrent() {
  const el = side()?.querySelector(".nav [aria-current=page]");
  if (!el || !side().hasAttribute("data-scrolls")) return;
  const at = el.getBoundingClientRect();
  const box = side().getBoundingClientRect();
  const shade = 24;
  if (at.top < box.top) side().scrollTop += at.top - box.top - shade;
  else if (at.bottom > box.bottom - shade) side().scrollTop += at.bottom - box.bottom + shade;
}

let sizes = null;
/** Watches the menu just drawn: the window, the text's size, the frame or a longer name change its height. */
export function mountMenu() {
  const el = side();
  if (!el) return;
  el.addEventListener("scroll", measure, { passive: true });
  sizes?.disconnect();
  sizes = new ResizeObserver(measure);
  for (const part of [el, ...el.children]) sizes.observe(part);
  measure();
}
