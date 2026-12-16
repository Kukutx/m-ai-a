/**
 * The session ended on its own while the console was open (it expired, or the key was revoked): the sign-in covers
 * the screen, and the pages stay under it as they were, open dialogs and typed text included, as the classic
 * console's "Sign in again" does. The same person signing in goes on where they were (a save works again); anyone
 * else starts afresh (session.tsx). It is a dialog over any dialog of the page, so it takes the focus and gives it
 * back afterwards. While it is open, the rest of the document is inert (inertOthers).
 */
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { useI18n } from "@m-ai-a/ui/i18n";
import { SignIn } from "./SignIn";

/**
 * Takes everything but the sign-in out of reach (screen readers, pointer, keyboard), as a native modal dialog does,
 * and gives it back when the sign-in closes (a ref callback's cleanup). Radix only hides the rest with aria-hidden,
 * which keeps live regions and every element around them, so a dialog of the page under the sign-in could still be
 * read and could still announce. Radix's focus guards stay as they are: the sign-in's focus trap uses them.
 */
export function inertOthers(content: HTMLElement | null) {
  if (!content) return;
  const made: Element[] = [];
  const body = content.ownerDocument.body;
  for (let at: Element = content; at !== body && at.parentElement; at = at.parentElement) {
    for (const other of Array.from(at.parentElement.children)) {
      if (other === at || other.hasAttribute("inert") || other.hasAttribute("data-radix-focus-guard")) continue;
      other.setAttribute("inert", "");
      made.push(other);
    }
  }
  return () => made.forEach((el) => el.removeAttribute("inert"));
}

export function SignInAgain() {
  const { t } = useI18n();
  return (
    <Dialog open>
      <DialogContent ref={inertOthers} size="screen" showCloseButton={false} onEscapeKeyDown={(e) => e.preventDefault()}>
        <DialogTitle className="sr-only">{t("Sign in again")}</DialogTitle>
        <DialogDescription className="sr-only">{t("Your session ended. Sign in again to go on: what you typed is kept.")}</DialogDescription>
        <SignIn ended kept />
      </DialogContent>
    </Dialog>
  );
}
