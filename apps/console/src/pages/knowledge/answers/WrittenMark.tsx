/**
 * What became of a question or a reply a verified answer was saved for («Answer written on…», «Corrected on…»), as the
 * classic console's writtenMark (views/answers.js): said to everyone who reads the page, whoever saved it.
 */
import * as React from "react";
import { cn } from "@m-ai-a/ui/lib/utils";
import { Check } from "lucide-react";

export function WrittenMark({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <span data-slot="written-mark" className={cn("inline-flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground", className)}>
      <Check aria-hidden="true" className="size-4 shrink-0" />
      <span>{children}</span>
    </span>
  );
}
