/** Facts, one per row: what it is, then its value; side by side from sm, stacked on phones. Beside a taller card the rows share the height. */
import * as React from "react";

export interface Fact {
  name: string;
  value: React.ReactNode;
}

export function FactList({ label, facts }: { label: string; facts: readonly Fact[] }) {
  return (
    <dl aria-label={label} className="flex flex-col divide-y rounded-lg border bg-card text-sm text-card-foreground">
      {facts.map((f) => (
        <div key={f.name} className="grid grow content-center gap-1 p-4 sm:grid-cols-3 sm:gap-4">
          <dt className="text-muted-foreground">{f.name}</dt>
          <dd className="min-w-0 break-words sm:col-span-2">{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}
