/**
 * The line that opens a fold (`<details>`), with the same mark in every page: a chevron that turns when it is open, not the
 * browser's own triangle. It answers a finger over 44 px round its middle (touch-icon), a mouse over at least 24 px, the
 * lines around it left where they are.
 */
import { ChevronRight } from "lucide-react";

export function FoldSummary({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <summary
      className={`relative -my-1 flex w-fit max-w-full touch-target touch-icon cursor-pointer list-none items-start gap-1 rounded-sm py-1 outline-none focus-visible:ring-(length:--focus-width) focus-visible:ring-ring [&::-webkit-details-marker]:hidden ${className}`}
    >
      {/* As tall as the first line, so the mark stands at its middle when the words take more. */}
      <span aria-hidden="true" className="flex h-lh shrink-0 items-center text-muted-foreground">
        <ChevronRight className="size-3.5 transition-transform in-[details[open]>summary]:rotate-90" />
      </span>
      <span className="min-w-0">{children}</span>
    </summary>
  );
}
