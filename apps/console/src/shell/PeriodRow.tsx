/**
 * The period of a page with figures (Overview, Usage). While another one is read the figures shown are dimmed (`UPDATING`)
 * and a ring turns after the period, in room that is there already, so nothing on the page moves; a screen reader is told
 * in words. Three buttons side by side; where the page has no room for them (a small phone with large text) a list of
 * choices, as Insights', whose ring stands in the place of its arrow.
 */
import { NativeSelect, NativeSelectOption } from "@m-ai-a/ui/components/native-select";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { ToggleGroup, ToggleGroupItem } from "@m-ai-a/ui/components/toggle-group";
import { useI18n } from "@m-ai-a/ui/i18n";
import { PERIODS, type Period } from "../period";

/** On what holds the figures, with `aria-busy` while those of another period (or site) are read: they stay, dimmed. */
export const UPDATING = "transition-opacity motion-reduce:transition-none aria-busy:opacity-60";

export function PeriodRow({ days, updating, onChange }: { days: Period; updating: boolean; onChange: (days: Period) => void }) {
  const { t } = useI18n();
  return (
    <div className="@container/period flex flex-wrap items-center gap-x-4 gap-y-2">
      <div className="flex items-center narrow-period:hidden">
        <ToggleGroup
          type="single"
          variant="outline"
          value={String(days)}
          onValueChange={(v) => {
            // A second click on the chosen period would clear it: the period stays.
            if (v) onChange(Number(v) as Period);
          }}
          aria-label={t("Period")}
        >
          {PERIODS.map((d) => (
            <ToggleGroupItem key={d} value={String(d)}>
              {t("{0} days", d)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        {/* It takes no room (-me): the buttons keep their width. On a phone with large text they end 0.75rem before the
            page: smaller, it ends where the page does. */}
        {updating ? (
          <Spinner aria-hidden="true" data-slot="period-busy" className="ms-3 -me-7 shrink-0 text-muted-foreground motion-reduce:animate-none @max-[19rem]/period:ms-[0.15rem] @max-[19rem]/period:-me-3 @max-[19rem]/period:size-[0.6rem]" />
        ) : null}
      </div>
      <div className="hidden w-full narrow-period:block">
        <NativeSelect aria-label={t("Period")} value={String(days)} busy={updating} onChange={(e) => onChange(Number(e.target.value) as Period)} className="w-full">
          {PERIODS.map((d) => (
            <NativeSelectOption key={d} value={String(d)}>
              {t("Last {0} days", d)}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </div>
      <p className="sr-only" role="status">
        {updating ? t("Updating…") : null}
      </p>
    </div>
  );
}
