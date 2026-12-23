/**
 * A row's text with what stands at its end (its actions) beside it. The text keeps its own spacing however tall the end
 * is: its lines are shorter beside the end and as wide as the row below it. A line in a box of its own that is as wide as
 * its words (`w-max max-w-full`) goes under the end when it does not fit beside it, so it wraps no more for it. In a wide
 * row (24rem) the end stands beside all of the text; in a tiny one, under it.
 */
import * as React from "react";
import { cn } from "@m-ai-a/ui/lib/utils";

export function AroundEnd({ end, className, children }: { end: React.ReactNode; className?: string; children: React.ReactNode }) {
  const row = React.useRef<HTMLDivElement>(null);
  const at = React.useRef<HTMLDivElement>(null);
  // The end comes after the text for a screen reader, and only what comes before it could float: a place of the same size
  // floats for it.
  React.useLayoutEffect(() => {
    const [box, held] = [row.current, at.current];
    if (!box || !held || typeof ResizeObserver === "undefined") return;
    const sized = new ResizeObserver(() => {
      box.style.setProperty("--end-w", `${held.offsetWidth}px`);
      box.style.setProperty("--end-h", `${held.offsetHeight}px`);
    });
    sized.observe(held);
    return () => sized.disconnect();
  }, []);
  return (
    <div ref={row} className={cn("grid grid-cols-1 @sm/row:flex @sm/row:items-start @sm/row:gap-3 tiny-row:flex tiny-row:flex-col tiny-row:gap-1", className)}>
      <div data-slot="row-text" className="col-start-1 row-start-1 min-w-0 @sm/row:flex-1">
        <span aria-hidden="true" className="float-end ms-3 mb-1 h-(--end-h) w-(--end-w) @sm/row:hidden tiny-row:hidden" />
        {children}
      </div>
      <div ref={at} className="col-start-1 row-start-1 self-start justify-self-end @sm/row:shrink-0 tiny-row:self-end">
        {end}
      </div>
    </div>
  );
}
