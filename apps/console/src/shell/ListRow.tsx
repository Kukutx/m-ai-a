/**
 * A row of a list: its name, what else is said of it close under it, and its actions at its end, beside both
 * (AroundEnd.tsx). A line that would wrap more for them takes the row's whole width under them. A word longer than the
 * row breaks inside, never past its edge.
 */
import type * as React from "react";
import { RowActions } from "@m-ai-a/ui/components/row-actions";
import { cn } from "@m-ai-a/ui/lib/utils";
import { AroundEnd } from "./AroundEnd";

export function ListRow({ name, actions, className, children }: { name: React.ReactNode; actions?: React.ReactNode; className?: string; children?: React.ReactNode }) {
  return (
    <li className={cn("@container/row", className)}>
      <AroundEnd className="wrap-anywhere" end={<RowActions className="justify-end empty:hidden">{actions}</RowActions>}>
        <div>{name}</div>
        <div className="mt-1 space-y-1">{children}</div>
      </AroundEnd>
    </li>
  );
}
