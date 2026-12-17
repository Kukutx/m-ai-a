/**
 * Said under a question while its first line is still a visitor's words, in the warning colour: one line, as
 * Insights says it, and what follows from it behind «?» (docs/console-texts.md rules 2 and 3). The line is a live
 * region that stays in place, empty and without a gap, until the note shows.
 */
import * as React from "react";
import { FieldDescription, FieldHelp } from "@m-ai-a/ui/components/field";
import { useI18n } from "@m-ai-a/ui/i18n";
import { AlertTriangle } from "lucide-react";

export function VisitorNote({ id, show }: { id: string; show: boolean }) {
  const { t } = useI18n();
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <p role="status" className="flex items-start gap-2 text-sm font-medium not-empty:mt-3">
        {show ? (
          <>
            <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
            <span>
              <span className="pe-6.5">{t("A visitor's words: rewrite them as the team would ask.")}</span>
              <FieldHelp label={t("More about this")} aria-expanded={open} aria-controls={`${id}-more`} onClick={() => setOpen((o) => !o)} className="-ms-5" />
            </span>
          </>
        ) : null}
      </p>
      {show ? (
        <FieldDescription id={`${id}-more`} hidden={!open} className="mt-1.5">
          {t("Until then the answer is not offered as a suggested question.")}
        </FieldDescription>
      ) : null}
    </>
  );
}
