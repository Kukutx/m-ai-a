/** Two halves of a page: one under the other, side by side from a wide screen (`wide-page:`), so a card of short lines never runs across the whole row half empty. */
import * as React from "react";

export function Halves({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-1 gap-x-6 gap-y-8 wide-page:grid-cols-2">{children}</div>;
}

/** One half: its parts one under the other. */
export function Half({ children }: { children: React.ReactNode }) {
  return <div className="flex min-w-0 flex-col gap-8">{children}</div>;
}
