/**
 * The line that offers a reload when the server has a newer console than this tab (update.ts), on the sign-in's first
 * step, where an old console may not get in; signed in, the frame says it (UpdateNotice). The region stays, empty, so the
 * line is read out when it appears.
 */
import * as React from "react";
import { Button } from "@m-ai-a/ui/components/button";
import { useI18n } from "@m-ai-a/ui/i18n";
import { useUpdateOffered } from "./update";

/** A region put on the page with its words already in it may not be read out: they come this long after it. */
export const FILL_AFTER = 100;

export function UpdateLine({ className = "" }: { className?: string }) {
  const offered = useUpdateOffered(false);
  const [there, setThere] = React.useState(false);
  React.useEffect(() => {
    const timer = setTimeout(() => setThere(true), FILL_AFTER);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div role="status" data-slot="update">
      {there && offered ? <Line className={className} /> : null}
    </div>
  );
}

function Line({ className }: { className: string }) {
  const { t } = useI18n();
  const line = React.useRef<HTMLDivElement>(null);
  // It goes, because the upgrade was taken back, with the focus in it: the focus goes to the page.
  React.useLayoutEffect(() => {
    const own = line.current;
    return () => {
      if (own?.contains(document.activeElement)) document.getElementById("main")?.focus({ preventScroll: true });
    };
  }, []);
  return (
    <div ref={line} className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border-s-4 border-s-primary bg-accent py-3 ps-4 pe-3 text-sm ${className}`}>
      <p className="min-w-0 grow basis-64">{t("An updated version of the console is available.")}</p>
      <div className="ms-auto flex items-center gap-1">
        {/* In the forms that guard what is typed (shell/unsaved.ts), the browser asks first. */}
        <Button size="sm" variant="outline" onClick={() => window.location.reload()}>
          {t("Reload")}
        </Button>
      </div>
    </div>
  );
}
