/**
 * The kit's unsaved-changes guard, wired to the console's router: a menu entry, Back or any other move inside the
 * console is held while the form holds changes that are not saved, and goes on only when the person agrees. Leaving
 * the page altogether (a reload, the classic console in the same tab) is the browser's own prompt, in the kit.
 */
import { useBlocker } from "@tanstack/react-router";
import { useUnsavedChanges, type UnsavedChanges } from "@m-ai-a/ui/components/unsaved-changes";

export function useUnsavedGuard(dirty: boolean): UnsavedChanges {
  const blocker = useBlocker({ shouldBlockFn: () => true, disabled: !dirty, enableBeforeUnload: false, withResolver: true });
  return useUnsavedChanges(dirty, blocker.status === "blocked" ? { proceed: blocker.proceed, stay: blocker.reset } : null);
}
