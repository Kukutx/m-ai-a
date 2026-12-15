/**
 * The session ended on its own while the console was open (it expired, or the key was revoked): the sign-in covers
 * the screen, and the pages stay under it as they were, open dialogs and typed text included, as the classic
 * console's "Sign in again" does. The same person signing in goes on where they were (a save works again); anyone
 * else starts afresh (session.tsx). It is a dialog over any dialog of the page, so it takes the focus and gives it
 * back afterwards.
 */
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { useI18n } from "@m-ai-a/ui/i18n";
import { SignIn } from "./SignIn";

export function SignInAgain() {
  const { t } = useI18n();
  return (
    <Dialog open>
      <DialogContent size="screen" showCloseButton={false} onEscapeKeyDown={(e) => e.preventDefault()}>
        <DialogTitle className="sr-only">{t("Sign in again")}</DialogTitle>
        <DialogDescription className="sr-only">{t("Your session ended. Sign in again to go on: what you typed is kept.")}</DialogDescription>
        <SignIn ended kept />
      </DialogContent>
    </Dialog>
  );
}
