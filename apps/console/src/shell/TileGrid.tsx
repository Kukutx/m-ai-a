/**
 * A row of figure tiles that never leaves an empty cell: the columns follow the number of tiles (as few rows as the
 * width allows, then as even as possible: five tiles are 3 + 2 on a tablet, not 4 + 1), and a last row with fewer
 * tiles shares the whole width (app.css, .tile-grid). `max`: the most tiles a row holds from each width. The names and
 * values of a row line up (evenTiles).
 */
import * as React from "react";

type Width = "base" | "sm" | "md" | "lg" | "xl";
const WIDTHS: Width[] = ["base", "sm", "md", "lg", "xl"];
const MAX: Record<Width, number> = { base: 1, sm: 2, md: 3, lg: 4, xl: 6 };

// Written out whole so that Tailwind finds each class.
const COLS: Record<Width, string[]> = {
  base: ["", "[--cols:1]", "[--cols:2]", "[--cols:3]", "[--cols:4]", "[--cols:5]", "[--cols:6]"],
  sm: ["", "sm:[--cols:1]", "sm:[--cols:2]", "sm:[--cols:3]", "sm:[--cols:4]", "sm:[--cols:5]", "sm:[--cols:6]"],
  md: ["", "md:[--cols:1]", "md:[--cols:2]", "md:[--cols:3]", "md:[--cols:4]", "md:[--cols:5]", "md:[--cols:6]"],
  lg: ["", "lg:[--cols:1]", "lg:[--cols:2]", "lg:[--cols:3]", "lg:[--cols:4]", "lg:[--cols:5]", "lg:[--cols:6]"],
  xl: ["", "xl:[--cols:1]", "xl:[--cols:2]", "xl:[--cols:3]", "xl:[--cols:4]", "xl:[--cols:5]", "xl:[--cols:6]"],
};

/** Columns for `n` tiles when a row holds at most `max`: the fewest rows, then rows as even as they can be. */
export function tileColumns(n: number, max: number): number {
  if (n < 1) return 1;
  const most = Math.max(1, Math.min(max, 6));
  return Math.ceil(n / Math.ceil(n / most));
}

/** The classes that set the columns at each width for `n` tiles. */
export function tileClasses(n: number, max: Partial<Record<Width, number>> = {}): string {
  let room = MAX.base;
  return WIDTHS.map((w) => {
    room = max[w] ?? (w === "base" ? MAX.base : Math.max(room, MAX[w]));
    return COLS[w][tileColumns(n, room)];
  }).join(" ");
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

function useEvenTiles(ref: React.RefObject<HTMLElement | null>) {
  React.useLayoutEffect(() => {
    const grid = ref.current;
    if (!grid) return;
    let width = -1;
    const run = () => evenTiles(grid);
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
  }, [ref]);
}

export function TileGrid({
  as: Tag = "div",
  max,
  className = "",
  children,
  ...props
}: { as?: "div" | "section" | "ul"; max?: Partial<Record<Width, number>>; className?: string; children: React.ReactNode } & React.HTMLAttributes<HTMLElement>) {
  const n = React.Children.toArray(children).length;
  const ref = React.useRef<HTMLElement>(null);
  useEvenTiles(ref);
  return (
    <Tag ref={ref as React.RefObject<never>} className={`tile-grid ${tileClasses(n, max)} ${className}`.trim()} {...props}>
      {children}
    </Tag>
  );
}
