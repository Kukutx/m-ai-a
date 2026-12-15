/** A titled part of a page: its heading, a line about it, then its content. */
import * as React from "react";

export function Section({ title, description, children }: { title: string; description?: React.ReactNode; children: React.ReactNode }) {
  const id = React.useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 id={id} className="font-heading text-lg font-semibold text-heading">
          {title}
        </h2>
        {description ? <div className="max-w-prose text-sm text-muted-foreground">{description}</div> : null}
      </div>
      {children}
    </section>
  );
}
