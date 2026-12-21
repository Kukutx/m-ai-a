/**
 * Settings side by side, one row per setting that differs (configDiff): its name (under its group's), then the two
 * values, each with its caption. One column on a phone, three from a tablet up; a long value scrolls in its cell,
 * which the keyboard can then reach.
 */
import { useI18n } from "@m-ai-a/ui/i18n";
import type { DiffRow, Shown } from "./configDiff";

function Value({ caption, value }: { caption: string; value: Shown }) {
  const long = value.text.length > 400;
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-xs font-semibold text-muted-foreground">{caption}</span>
      <div
        dir="auto"
        tabIndex={long ? 0 : undefined}
        role={long ? "region" : undefined}
        aria-label={long ? caption : undefined}
        className="max-h-48 overflow-y-auto text-sm break-words whitespace-pre-wrap"
      >
        {value.text}
      </div>
      {value.note ? <span className="text-xs text-muted-foreground">{value.note}</span> : null}
    </div>
  );
}

export function DiffTable({ rows, before, after, label }: { rows: readonly DiffRow[]; before: string; after: string; label: string }) {
  const { t } = useI18n();
  if (!rows.length) return <p className="text-sm text-muted-foreground">{t("No setting differs.")}</p>;
  return (
    <ul aria-label={label} className="flex flex-col divide-y rounded-lg border bg-card">
      {rows.map((r) => (
        <li key={r.key} className="grid gap-3 p-3 md:grid-cols-3">
          <div className="flex min-w-0 flex-col gap-0.5">
            {r.group ? <span className="text-xs text-muted-foreground">{r.group}</span> : null}
            <span className="font-medium break-words text-heading">{r.label}</span>
          </div>
          <Value caption={before} value={r.was} />
          <Value caption={after} value={r.now} />
        </li>
      ))}
    </ul>
  );
}
