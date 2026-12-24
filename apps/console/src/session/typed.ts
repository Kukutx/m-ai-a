/**
 * What waits to be saved on this page when somebody signs in or out in another tab: the forms that ask before they are
 * left (`useUnsavedGuard`), and what the person typed in any other dialog still open (a reason, a note, a customer's
 * details), or the files they chose there. A dialog closes once it is saved or left, so its fields count as long as they are there; a page's own search
 * and filters do not.
 */
import { hasUnsavedChanges } from "@m-ai-a/ui/components/unsaved-changes";

type TextField = HTMLInputElement | HTMLTextAreaElement;

const isTextField = (el: EventTarget | null): el is TextField => el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;

/** The fields the person types in, from now on, and those a file is chosen in: `beforeinput` is theirs alone, never a field the browser filled in. */
export function watchTyping(counts: (field: TextField) => boolean = () => true): { any: () => boolean; stop: () => void } {
  const fields = new Set<TextField>();
  const onType = ({ target }: Event) => void (isTextField(target) && counts(target) && fields.add(target));
  const onFile = (e: Event) => void (isTextField(e.target) && e.target.type === "file" && onType(e));
  document.addEventListener("beforeinput", onType, true);
  document.addEventListener("change", onFile, true);
  return {
    any: () => {
      for (const field of fields) if (!field.isConnected) fields.delete(field);
      return [...fields].some((field) => field.value !== "");
    },
    stop: () => {
      document.removeEventListener("beforeinput", onType, true);
      document.removeEventListener("change", onFile, true);
    },
  };
}

let dialogs: ReturnType<typeof watchTyping> | null = null;

/** Remembers what is typed in dialogs while someone is signed in (session.tsx), not in the sign-in that covers them. */
export function watchDialogs(signedIn: () => boolean): () => void {
  const watch = (dialogs = watchTyping((field) => signedIn() && field.closest('[role="dialog"], [role="alertdialog"]') !== null));
  return () => {
    watch.stop();
    if (dialogs === watch) dialogs = null;
  };
}

export const typedHere = (): boolean => hasUnsavedChanges() || dialogs?.any() === true;
