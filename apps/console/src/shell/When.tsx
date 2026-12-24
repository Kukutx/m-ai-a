/**
 * A moment in a list: in few characters («Today, 10:38», «23 Dec»), whole under the pointer, for screen readers and on a
 * phone, where a row says it once opened. The one way a column of dates is written; a transcript and the activity log keep
 * the whole date.
 */
import { useI18n } from "@m-ai-a/ui/i18n";
import { dateTime, shortTime } from "../words";

export function When({ at }: { at: string | null | undefined }) {
  const { lang } = useI18n();
  if (!at) return "—";
  const whole = dateTime(lang, at);
  return (
    <time dateTime={at} title={whole} className="whitespace-nowrap">
      <span aria-hidden="true" className="@max-lg/rows:hidden">
        {shortTime(lang, at)}
      </span>
      <span className="sr-only @max-lg/rows:not-sr-only">{whole}</span>
    </time>
  );
}
