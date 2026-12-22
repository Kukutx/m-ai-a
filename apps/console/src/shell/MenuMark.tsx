/**
 * The mark beside the console's name: the first of the pictures that loads (the organisation's logo, then the installation's
 * mark), else the product's own on the console's colour, as the classic console draws it (lib/ui.js brand()).
 */
import * as React from "react";
import { BrandMark } from "../signin/AuthLayout";

export function MenuMark({ sources, className }: { sources: readonly string[]; className: string }) {
  const key = sources.join("\n");
  // The pictures none of which loaded; others get their chance.
  const [missing, setMissing] = React.useState<string | null>(null);
  if (key && missing !== key) return <BrandMark sources={sources} className={className} onMissing={() => setMissing(key)} />;
  return (
    <span aria-hidden="true" className={`${className} grid shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground`}>
      <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M5 5h14v10H10l-5 4z" />
      </svg>
    </span>
  );
}
