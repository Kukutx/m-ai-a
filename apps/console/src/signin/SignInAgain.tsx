/**
 * The session ended on its own while the console was open (it expired, or the key was revoked): the sign-in covers
 * the screen, and the pages stay under it as they were, open dialogs and typed text included, as the classic
 * console's "Sign in again" does. The same person signing in goes on where they were (a save works again); anyone
 * else starts afresh (session.tsx). It is a dialog over any dialog of the page, so it takes the focus and gives it
 * back afterwards. While it is open, the rest of the document is inert (inertOthers), and Back or any other move
 * of the pages is refused without a word (holdMoves, from main.tsx).
 */
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { useI18n } from "@m-ai-a/ui/i18n";
import { SignIn } from "./SignIn";

/**
 * Takes everything but the sign-in out of reach (screen readers, pointer, keyboard), as a native modal dialog does,
 * and gives it back when the sign-in closes (a ref callback's cleanup). Radix only hides the rest with aria-hidden,
 * which keeps live regions and every element around them, so a dialog of the page under the sign-in could still be
 * read and could still announce. Radix's focus guards stay as they are: the sign-in's focus trap uses them.
 *
 * What arrives while it is open (a dialog, a menu or a message of the page, portalled to <body>) is out of reach
 * too, and nothing hides the sign-in from screen readers (a modal layer that opens sets aria-hidden on the rest).
 * What is out of reach is on no sheet either when the page is printed or saved as a PDF (data-covered, app.css).
 * The sign-in itself portals nothing; a layer of its own would have to open inside it.
 */
export function inertOthers(content: HTMLElement | null) {
  if (!content) return;
  const made: Element[] = [];
  const covered: Element[] = [];
  const body = content.ownerDocument.body;
  const path: Element[] = [];
  for (let at: Element = content; at !== body && at.parentElement; at = at.parentElement) path.push(at);
  const take = (node: Node) => {
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const other = node as Element;
    if (path.includes(other) || other.hasAttribute("data-covered") || other.hasAttribute("data-radix-focus-guard")) return;
    other.setAttribute("data-covered", "");
    covered.push(other);
    if (other.hasAttribute("inert")) return;
    other.setAttribute("inert", "");
    made.push(other);
  };
  for (const at of path) Array.from(at.parentElement!.children).forEach(take);
  const watch = new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === "childList") r.addedNodes.forEach(take);
      else if ((r.target as Element).getAttribute("aria-hidden") === "true") (r.target as Element).removeAttribute("aria-hidden");
    }
  });
  // One call per element (a second call would replace the first one's options): new children of each level, and
  // aria-hidden on the sign-in's own path.
  const watched = new Map<Element, MutationObserverInit>();
  for (const at of path) {
    watched.set(at.parentElement!, { ...watched.get(at.parentElement!), childList: true });
    watched.set(at, { ...watched.get(at), attributes: true, attributeFilter: ["aria-hidden"] });
  }
  watched.forEach((options, el) => watch.observe(el, options));
  return () => {
    watch.disconnect();
    made.forEach((el) => el.removeAttribute("inert"));
    covered.forEach((el) => el.removeAttribute("data-covered"));
  };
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
