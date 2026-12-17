/**
 * A row of figure tiles that never leaves an empty cell: the columns follow the number of tiles (as few rows as the
 * width allows, then as even as possible: five tiles are 3 + 2 on a tablet, not 4 + 1), and a last row with fewer
 * tiles shares the whole width (app.css, .tile-grid). `max`: the most tiles a row holds from each width.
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

export function TileGrid({
  as: Tag = "div",
  max,
  className = "",
  children,
  ...props
}: { as?: "div" | "section" | "ul"; max?: Partial<Record<Width, number>>; className?: string; children: React.ReactNode } & React.HTMLAttributes<HTMLElement>) {
  const n = React.Children.toArray(children).length;
  return (
    <Tag className={`tile-grid ${tileClasses(n, max)} ${className}`.trim()} {...props}>
      {children}
    </Tag>
  );
}
