/** A titled part of a page: its heading, a line about it, then its content. */
import * as React from "react";

/** `titleRef`: its heading takes the focus when what had it is gone. */
export function Section({ title, titleRef, description, children }: { title: string; titleRef?: React.Ref<HTMLHeadingElement>; description?: React.ReactNode; children: React.ReactNode }) {
  const id = React.useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <div className="flex flex-col">
        <h2 id={id} ref={titleRef} tabIndex={titleRef ? -1 : undefined} className="font-heading text-lg font-semibold text-heading outline-none">
          {title}
        </h2>
        {description ? <div className="text-sm text-muted-foreground">{description}</div> : null}
      </div>
      {children}
    </section>
  );
}
