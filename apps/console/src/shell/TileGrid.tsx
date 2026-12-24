/**
 * A row of figure tiles that never leaves an empty cell, as the classic console's rows of figures: as many tiles to a
 * row as fit at 11rem each in the grid's own width (the side menu, a dialog and the text size all count, not the
 * screen), at most eight, then rows as even as they can be with the fuller rows first (five where four fit: 3 + 2;
 * seven where three fit: 3 + 2 + 2). `least`: the fewest tiles to a row, unless their words would not fit. The tiles of a row are
 * equally tall (app.css, .tile-grid), and their names and values line up (evenTiles).
 */
import * as React from "react";

/** The narrowest a tile is, in rem, and the most tiles a row holds. */
const TILE = 11;
const MOST = 8;

/** The columns of each of `n` tiles when a row holds at most `fit`: the fewest rows, then rows differing by one tile at most, the fuller rows first. */
export function tilePlan(n: number, fit: number): number[] {
  if (n < 1) return [];
  const rows = Math.ceil(n / Math.max(1, Math.min(fit, MOST)));
  const small = Math.floor(n / rows);
  const fuller = (n - small * rows) * (small + 1);
  return Array.from({ length: n }, (_, i) => (i < fuller ? small + 1 : small));
}

/** The part of its least width a tile keeps where `least` holds more to a row than fit: 7.85 of its 11rem, the room of
 *  the longest word of a name («dall'assistente») in the smaller padding (app.css). */
const HELD = 7.85 / TILE;

/**
 * How many tiles at least `tile` wide fit in `width` with `gap` between them: at least `least` while each keeps the room
 * of a long word (not on a phone 360 wide with the text at 125 %, nor on a wider one at 150 %), at most eight.
 */
export function tilesThatFit(width: number, tile: number, gap: number, least = 1): number {
  const held = width >= least * tile * HELD + (least - 1) * gap ? least : 1;
  return Math.max(1, held, Math.min(MOST, Math.floor((width + gap) / (tile + gap))));
}

/** Sets each tile's columns (--cols, app.css) from the grid's width, for tiles at least `tile` rem wide. */
function layOut(grid: HTMLElement, least: number, tile: number): void {
  const tiles = [...grid.children] as HTMLElement[];
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const gap = parseFloat(getComputedStyle(grid).columnGap) || 0;
  const plan = tilePlan(tiles.length, tilesThatFit(grid.clientWidth, tile * rem, gap, least));
  tiles.forEach((t, i) => t.style.setProperty("--cols", String(plan[i] ?? 1)));
}

/** The sizes a row's figures step down through, the figure's own first (data-fit on the kit's CardTitle). */
const FITS = ["", "xl", "lg", "base"] as const;

/** Whether a text stays on one line inside its box and its card. */
function fits(el: HTMLElement): boolean {
  const range = document.createRange();
  range.selectNodeContents(el);
  const lines = new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))).size;
  const card = (el.closest("[data-slot=card]") ?? el).getBoundingClientRect();
  return lines <= 1 && el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= card.right + 0.5;
}

/**
 * Lines a row of figure tiles up, as Stripe's and Vercel's dashboards do: the names of a row take the height of its
 * longest (so the values start on one line), and the values of a row share one size, the figure's own unless one of
 * them does not fit on one line at it. Run again when the width or the content changes.
 */
export function evenTiles(grid: HTMLElement): void {
  const tiles = [...grid.children] as HTMLElement[];
  const names = tiles.map((t) => t.querySelector<HTMLElement>("[data-slot=card-description]"));
  const values = tiles.map((t) => t.querySelector<HTMLElement>("[data-slot=card-title][data-variant^=figure]"));
  for (const n of names) n?.style.removeProperty("min-height");
  for (const v of values) v?.removeAttribute("data-fit");
  const rows = new Map<number, number[]>();
  tiles.forEach((t, i) => {
    const top = Math.round(t.getBoundingClientRect().top);
    rows.set(top, [...(rows.get(top) ?? []), i]);
  });
  for (const row of rows.values()) {
    const rowNames = row.map((i) => names[i]).filter((n): n is HTMLElement => Boolean(n));
    if (rowNames.length > 1) {
      const tallest = Math.max(...rowNames.map((n) => n.getBoundingClientRect().height));
      for (const n of rowNames) n.style.minHeight = `${tallest}px`;
    }
    const rowValues = row.map((i) => values[i]).filter((v): v is HTMLElement => Boolean(v));
    for (const fit of FITS) {
      for (const v of rowValues) if (fit) v.setAttribute("data-fit", fit);
      if (rowValues.every(fits)) break;
    }
  }
}

/**
 * Keeps the rows of the element's children even (--cols on each, as TileGrid's tiles) while its width or content
 * changes; `tile`: the narrowest a child is, in rem (Getting started's steps are wider than figures).
 */
export function useTiles(ref: React.RefObject<HTMLElement | null>, least = 1, tile = TILE) {
  React.useLayoutEffect(() => {
    const grid = ref.current;
    if (!grid) return;
    let width = -1;
    const run = () => {
      layOut(grid, least, tile);
      evenTiles(grid);
    };
    if (typeof ResizeObserver === "undefined" || typeof MutationObserver === "undefined") return run();
    const sized = new ResizeObserver(([entry]) => {
      const w = Math.round(entry?.contentRect.width ?? 0);
      if (w === width) return;
      width = w;
      run();
    });
    sized.observe(grid);
    // New values (a period chosen, data loaded); not our own attributes.
    const changed = new MutationObserver(run);
    changed.observe(grid, { childList: true, subtree: true, characterData: true });
    void document.fonts?.ready.then(run);
    return () => {
      sized.disconnect();
      changed.disconnect();
    };
  }, [ref, least, tile]);
}

export function TileGrid({
  as: Tag = "div",
  least = 1,
  className = "",
  children,
  ...props
}: { as?: "div" | "section" | "ul"; least?: number; className?: string; children: React.ReactNode } & React.HTMLAttributes<HTMLElement>) {
  const ref = React.useRef<HTMLElement>(null);
  useTiles(ref, least);
  return (
    <Tag ref={ref as React.RefObject<never>} className={`tile-grid ${className}`.trim()} {...props}>
      {children}
    </Tag>
  );
}
