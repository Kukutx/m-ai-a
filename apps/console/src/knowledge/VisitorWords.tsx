/**
 * The warning under a question that is still a visitor's words (a gap, a rated answer or a top question taken from
 * Insights): bold, with the warning icon, the same in every window that takes such a question (the verified answer,
 * the answers' form, the suggested question). A live region that stays, empty, once the text is the team's, so a
 * screen reader hears it come and go; it takes no room while empty. Put it right after the question's field.
 */
import { useI18n } from "@m-ai-a/ui/i18n";
import { AlertTriangle } from "lucide-react";
import { VISITOR_WORDS } from "./answers";

export function VisitorWords({ shown }: { shown: boolean }) {
  const { t } = useI18n();
  return (
    <p role="status" className="flex items-start gap-2 text-sm font-medium not-empty:mt-3">
      {shown ? (
        <>
          <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
          {t(VISITOR_WORDS)}
        </>
      ) : null}
    </p>
  );
}
