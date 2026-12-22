/**
 * Cards of different heights in two columns, each as tall as its own content, from 56rem of the page's own width (a
 * container query: the side menu and the text size count); one under the other below. In the order given, each card
 * goes under the shorter column (columnsOf), so neither column runs on beside an empty one: the order of the page's
 * reading, of the keyboard and of a phone stays the same. The cards float to the two sides, which leaves them where
 * they are in the page: one that changes side keeps its state (a list shown whole) and the focus.
 */
import * as React from "react";
import { cn } from "@m-ai-a/ui/lib/utils";

export type Side = "start" | "end";

/** The side of each card, given their heights: the next goes under the shorter column, the first one on a tie. */
export function columnsOf(heights: readonly number[]): Side[] {
  let start = 0;
  let end = 0;
  return heights.map((h) => {
    if (start <= end) {
      start += h;
      return "start";
    }
    end += h;
    return "end";
  });
}

/** A change of width smaller than this (rem) is a scrollbar's, which the cards' own places can bring: not a new width. */
const SCROLLBAR = 1.5;

/** `by`: what the cards show (the data); the cards are placed again when it changes, not when one of them opens. */
export function CardColumns({ by, children }: { by: unknown; children: React.ReactNode }) {
  const cards = React.Children.toArray(children);
  const box = React.useRef<HTMLDivElement>(null);
  const [sides, setSides] = React.useState<readonly Side[]>([]);
  React.useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    // Both columns are as wide, so a card is as tall on either side: its height does not depend on where it is.
    const place = () => {
      const next = columnsOf([...el.children].map((c) => c.getBoundingClientRect().height));
      setSides((was) => (was.length === next.length && was.every((s, i) => s === next[i]) ? was : next));
    };
    place();
    if (typeof ResizeObserver === "undefined") return;
    // The box's width is its parent's, never its cards'; a scrollbar that comes or goes with them is left out.
    let width = el.clientWidth;
    const sized = new ResizeObserver(() => {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      if (Math.abs(el.clientWidth - width) < SCROLLBAR * rem) return;
      width = el.clientWidth;
      place();
    });
    sized.observe(el);
    return () => sized.disconnect();
  }, [by, cards.length]);
  return (
    <div className="@container/columns">
      <div ref={box} className="-mb-6 flow-root">
        {cards.map((card, i) => (
          <div
            key={React.isValidElement(card) ? card.key : i}
            className={cn(
              "pb-6 @4xl/columns:w-1/2",
              (sides[i] ?? (i % 2 ? "end" : "start")) === "start" ? "@4xl/columns:float-start @4xl/columns:clear-start @4xl/columns:pe-3" : "@4xl/columns:float-end @4xl/columns:clear-end @4xl/columns:ps-3",
            )}
          >
            {card}
          </div>
        ))}
      </div>
    </div>
  );
}
