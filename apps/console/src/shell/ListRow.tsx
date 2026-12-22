/**
 * A row of a list: its name with its actions beside it, and what else is said of it under both, as wide as the row. Where
 * the row has the room (24rem) the actions stand beside all of it, so its lines stay close together. A word or a date
 * longer than the row breaks inside, never past its edge.
 */
import type * as React from "react";
import { RowActions } from "@m-ai-a/ui/components/row-actions";
import { cn } from "@m-ai-a/ui/lib/utils";

export function ListRow({ name, actions, className, children }: { name: React.ReactNode; actions?: React.ReactNode; className?: string; children?: React.ReactNode }) {
  return (
    <li className={cn("@container/row", className)}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1 wrap-anywhere">
        <div className="contents @sm/row:flex @sm/row:min-w-0 @sm/row:flex-col @sm/row:gap-1">
          <div className="min-w-0 self-center @sm/row:self-auto">{name}</div>
          <div className="col-span-full flex min-w-0 flex-col items-start gap-1">{children}</div>
        </div>
        <RowActions className="col-start-2 row-start-1 empty:hidden">{actions}</RowActions>
      </div>
    </li>
  );
}
