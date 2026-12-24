/**
 * Facts, one per row: what it is, then its value; side by side from sm, stacked on phones. Its words start where a
 * table's do. Beside a taller card the rows share the height.
 */
import * as React from "react";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { useI18n } from "@m-ai-a/ui/i18n";
import { LongText } from "./LongText";

export interface Fact {
  name: string;
  value: React.ReactNode;
}

export function FactList({ label, facts }: { label: string; facts: readonly Fact[] }) {
  return (
    <dl aria-label={label} className="flex flex-col divide-y rounded-xl border bg-card text-sm text-card-foreground">
      {facts.map((f) => (
        <div key={f.name} className="grid grow content-center gap-x-4 gap-y-0.5 px-4 py-2.5 sm:grid-cols-3 sm:px-4.5">
          <dt className="text-muted-foreground">{f.name}</dt>
          <dd className="min-w-0 wrap-anywhere sm:col-span-2">{typeof f.value === "string" ? <LongText>{f.value}</LongText> : f.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The same list while its values are read: each name and the place of its value, so what follows does not move. */
export function FactListLoading({ label, names }: { label: string; names: readonly string[] }) {
  const { t } = useI18n();
  return (
    <div role="status" aria-label={t("Loading")}>
      <FactList label={label} facts={names.map((name) => ({ name, value: <Skeleton className="h-5 w-40 max-w-full" /> }))} />
    </div>
  );
}
