/**
 * The period of a page with figures (Overview, Usage) and, while another one is read, a word that says so. Three buttons
 * side by side; where the page has no room for them (a small phone with large text) a list of choices, as Insights'.
 */
import { NativeSelect, NativeSelectOption } from "@m-ai-a/ui/components/native-select";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { ToggleGroup, ToggleGroupItem } from "@m-ai-a/ui/components/toggle-group";
import { useI18n } from "@m-ai-a/ui/i18n";
import { PERIODS, type Period } from "../period";

export function PeriodRow({ days, updating, onChange }: { days: Period; updating: boolean; onChange: (days: Period) => void }) {
  const { t } = useI18n();
  return (
    <div className="@container/period flex flex-wrap items-center gap-x-4 gap-y-2">
      <ToggleGroup
        type="single"
        variant="outline"
        value={String(days)}
        onValueChange={(v) => {
          // A second click on the chosen period would clear it: the period stays.
          if (v) onChange(Number(v) as Period);
        }}
        aria-label={t("Period")}
        className="narrow-period:hidden"
      >
        {PERIODS.map((d) => (
          <ToggleGroupItem key={d} value={String(d)}>
            {t("{0} days", d)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <div className="hidden w-full narrow-period:block">
        <NativeSelect aria-label={t("Period")} value={String(days)} onChange={(e) => onChange(Number(e.target.value) as Period)} className="w-full">
          {PERIODS.map((d) => (
            <NativeSelectOption key={d} value={String(d)}>
              {t("Last {0} days", d)}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </div>
      <p className="flex items-center gap-2 text-sm text-muted-foreground empty:sr-only" role="status">
        {updating ? (
          <>
            <Spinner aria-hidden="true" />
            {t("Updating…")}
          </>
        ) : null}
      </p>
    </div>
  );
}
