// A page's cards in columns on a wide screen (1.0.56), so that no column runs on beside empty ones and no short card leaves
// a hole beside a tall one. Each column keeps the page's order, and what is read, and where Tab goes, follows the
// columns: down the first, then the next. The cards are placed before they are first painted, by their real heights, and
// again only when the number of columns, the cards shown or the text size change: a card that grows, its advanced
// settings opened or an error in it, pushes down those under it and moves none to another column. On narrower screens and
// on paper the page is one column (look.css .card-columns); on a phone each card opens from its title (foldCards.js).
import { foldCards } from "./foldCards.js";

/** Columns from these widths up. */
const STEPS = [["(min-width:2200px)", 3], ["(min-width:1600px)", 2]];
/** The room (px) a column may leave under its last card: that card takes it up, so the columns end together. */
const REST = 100;
/** The room to aim at: pictures still loading make their cards a little taller afterwards. */
const EVEN = 60;
/** What two cards out of the page's order cost, in px of room left. */
const OUT_OF_ORDER = 4;

/** How many arrangements may be tried (13 cards in 3 columns): a page of more cards goes by a rule. */
const TRIED = 3 ** 11;

/**
 * The column of each card, given their heights in the page's order: every column within EVEN of the tallest where that
 * can be, with as few cards as can be out of the page's order. The first card starts the first column, the last one
 * ends the last. With many cards, each goes under the shortest column.
 */
export function place(heights, n, gap = 0) {
  const at = [];
  const tall = Array(n).fill(-gap);
  if (n ** (heights.length - 2) > TRIED) {
    for (const height of heights) {
      at.push(tall.indexOf(Math.min(...tall)));
      tall[at.at(-1)] += height + gap;
    }
    return at;
  }
  // No arrangement has a shortest column above the average: what a column has over it is the least that can be left.
  const average = heights.reduce((sum, height) => sum + height + gap, 0) / n - gap;
  let best = { cost: Infinity, columns: heights.map(() => 0) };
  const walk = (i, swaps) => {
    const cost = Math.max(EVEN, Math.max(...tall) - (i < heights.length ? average : Math.min(...tall))) + swaps * OUT_OF_ORDER;
    if (cost >= best.cost) return;
    if (i === heights.length) {
      if (!tall.includes(-gap)) best = { cost, columns: [...at] };
      return;
    }
    const [from, to] = i === 0 ? [0, 0] : i === heights.length - 1 ? [n - 1, n - 1] : [0, n - 1];
    for (let c = from; c <= to; c++) {
      let after = 0;
      for (const column of at) if (column > c) after++;
      at.push(c);
      tall[c] += heights[i] + gap;
      walk(i + 1, swaps + after);
      tall[c] -= heights[i] + gap;
      at.pop();
    }
  };
  walk(0, 0);
  return best.columns;
}

/**
 * Puts the cards of `content` (its children `.card`, one after the other) in columns while the window is wide enough;
 * `most`: no more columns than these, for cards whose rows need the room.
 */
export function cardColumns(content, { most = Infinity } = {}) {
  foldCards(content);
  if (typeof ResizeObserver !== "function") return;
  const cards = [];
  let columns = [];
  let made = "";
  const arrange = () => {
    // One added since goes after the others.
    const added = [...content.children].filter((child) => child.matches(".card") && !cards.includes(child));
    cards.push(...added);
    for (const card of added) seen.observe(card);
    const inPage = cards.filter((card) => content.contains(card));
    const shown = inPage.filter((card) => card.offsetHeight);
    if (!shown.length) return;
    const n = Math.min(shown.length, most, STEPS.find(([width]) => matchMedia(width).matches)?.[1] ?? 1);
    const now = `${n} ${getComputedStyle(document.documentElement).fontSize} ${shown.map((card) => cards.indexOf(card))}`;
    if (now !== made) {
      made = now;
      lay(n, inPage, shown);
    }
    level();
  };
  const lay = (n, inPage, shown) => {
    if (n < 2 && !columns.length) return;
    const focused = content.contains(document.activeElement) ? document.activeElement : null;
    const old = columns;
    const start = old[0] ?? inPage[0];
    content.classList.toggle("card-columns", n > 1);
    if (n < 2) {
      columns = [];
      start.before(...inPage);
    } else {
      columns = Array.from({ length: n }, () => Object.assign(document.createElement("div"), { className: "card-col" }));
      content.style.setProperty("--columns", n);
      start.before(...columns);
      // All in the first column first: each card's height at a column's width.
      columns[0].append(...inPage);
      const to = place(shown.map((card) => card.offsetHeight), n, parseFloat(getComputedStyle(columns[0]).rowGap) || 0);
      // A card not shown yet goes with the one before it.
      let column = 0;
      for (const card of inPage) {
        if (shown.includes(card)) column = to[shown.indexOf(card)];
        columns[column].append(card);
      }
    }
    for (const column of old) column.remove();
    if (focused && document.activeElement !== focused) focused.focus({ preventScroll: true });
  };
  /** The last card of a column takes up a small rest under it; a larger one stays the page's, so no card hides a hole. */
  const level = () => {
    for (const column of columns) column.classList.remove("level");
    const rests = columns.map((column) => {
      const last = [...column.children].findLast((card) => card.offsetHeight);
      return last ? column.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom : Infinity;
    });
    columns.forEach((column, i) => column.classList.toggle("level", rests[i] <= REST));
  };
  const later = () => requestAnimationFrame(arrange);
  const seen = new ResizeObserver(later);
  later();
  seen.observe(content);
}
