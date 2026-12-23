/**
 * A support session that ended while its tab was open (unused for a while, revoked, closed by the operator, or with the
 * sign-in it was opened from): signing in again here would be someone else's sign-in, so the tab says so and offers to
 * close. It covers the whole screen and names the tab: whoever reads it may not be the operator. It comes with the
 * console's first file, since the server may be out of reach by the time it is needed.
 *
 * Over the customer's pages (`expired`), while the operator may be signing in again: until when they wait under it.
 */
import * as React from "react";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { useI18n } from "@m-ai-a/ui/i18n";
import { dateWithTime } from "@m-ai-a/ui/lib/moment";
import { setBrandAccent } from "@m-ai-a/ui/lib/theme";
import { useThemeChoice } from "../prefs";
import { useSession } from "../session/session";
import { inertOthers } from "../signin/SignInAgain";

export function SupportEnded() {
  const { t, lang } = useI18n();
  const { state, keptUntil } = useSession();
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
              {state.status === "signed-in" && keptUntil !== null
                ? t(
                    "The sign-in it was opened from has ended in this browser. If you are signing in again in another tab, this page goes on by itself, if it still can. Otherwise it is cleared at {0}, with what was typed in it.",
                    dateWithTime(lang, new Date(keptUntil).toISOString(), { hour: "2-digit", minute: "2-digit" }),
                  )
                : state.status === "signed-out" && state.replaced
                ? t("Someone signed in again in this browser, and it ended with the sign-in it was opened from. To go on, choose «Enter its console» again on the customer's page.")
                : state.status === "signed-out" && state.withOwn
                ? t("It ended with the sign-in it was opened from, which is over in this browser. To go on, sign in to the console again and choose «Enter its console» on the customer's page.")
                : t("It ended after a while without use, or the customer or we closed it. To go on, choose «Enter its console» again on the customer's page.")}
            </DialogDescription>
            <Button onClick={() => window.close()}>{t("Close this tab")}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
