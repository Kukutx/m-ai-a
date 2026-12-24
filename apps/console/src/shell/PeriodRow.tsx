/**
 * The period of a page with figures (Overview, Usage). While another one is read the figures shown are dimmed (`UPDATING`)
 * and a ring turns before the period, in room that is there already, so nothing on the page moves; a screen reader is told
 * in words. Three buttons side by side at the end of the title's row (PageHeading `period`); on a phone too narrow for them
 * (large text) a list of choices, as Insights', whose ring stands in the place of its arrow.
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
    // Beside the title it is as wide as its buttons; on a phone its row's width decides (a container has none of its own).
    <div className="flex items-center max-sm:@container/period">
      <div className="flex items-center narrow-period:hidden">
        {/* It takes no room (-ms), so the buttons stay where they are; on a phone, where they start at the page's edge,
            it turns after them. */}
        {updating ? <Spinner quiet aria-hidden="true" data-slot="period-busy" className="-ms-7 me-3 shrink-0 max-sm:order-last max-sm:ms-3 max-sm:-me-7 @max-xs/period:ms-0.5 @max-xs/period:-me-3 @max-xs/period:size-2.5" /> : null}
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
