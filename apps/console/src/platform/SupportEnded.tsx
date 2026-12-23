/**
 * A support session that ended while its tab was open (unused for a while, revoked, closed by the operator, or with the
 * sign-in it was opened from): signing in again here would be someone else's sign-in, so the tab says so and offers to
 * close. It covers the whole screen and names the tab: whoever reads it may not be the operator. It comes with the
 * console's first file, since the server may be out of reach by the time it is needed.
 */
import * as React from "react";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { useI18n } from "@m-ai-a/ui/i18n";
import { setBrandAccent } from "@m-ai-a/ui/lib/theme";
import { useThemeChoice } from "../prefs";
import { useSession } from "../session/session";
import { inertOthers } from "../signin/SignInAgain";

export function SupportEnded() {
  const { t } = useI18n();
  const { state } = useSession();
  const title = t("The support session has ended");
  React.useEffect(() => {
    document.title = title;
  }, [title]);
  // Nor the customer's colour.
  const [theme] = useThemeChoice();
  React.useEffect(() => setBrandAccent(null, theme), [theme]);
  return (
    <Dialog open>
      <DialogContent ref={inertOthers} size="screen" showCloseButton={false} onEscapeKeyDown={(e) => e.preventDefault()}>
        <div className="flex min-h-svh items-center justify-center p-6">
          <div className="flex max-w-md flex-col items-center gap-4 text-center">
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>
              {state.status === "signed-out" && state.replaced
                ? t("Someone signed in again in this browser, and it ended with the sign-in it was opened from. To go on, choose «Enter its console» again on the customer's page.")
                : t("It ended after a while without use, or the customer or we closed it. To go on, choose «Enter its console» again on the customer's page.")}
            </DialogDescription>
            <Button onClick={() => window.close()}>{t("Close this tab")}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
