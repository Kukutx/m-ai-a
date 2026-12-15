/**
 * The kit's unsaved-changes guard, wired to the console's router: a menu entry, Back or any other move to another
 * page is held while the form holds changes that are not saved, and goes on only when the person agrees. A move that
 * stays on the page (its period, a tab in its address) keeps the form, so it passes. Leaving the page altogether (a
 * reload, the classic console in the same tab) is the browser's own prompt, in the kit.
 */
import * as React from "react";
import { useBlocker } from "@tanstack/react-router";
import { useUnsavedChanges, type UnsavedChanges } from "@m-ai-a/ui/components/unsaved-changes";

export interface UnsavedGuard extends UnsavedChanges {
  /**
   * Lets the move that follows at once pass without asking: call it after a successful save, before moving away (the
   * form still reads as changed until it draws again). A later move asks as usual.
   */
  allowNextMove: () => void;
}

export function useUnsavedGuard(dirty: boolean): UnsavedGuard {
  const pass = React.useRef(false);
  const allowNextMove = React.useCallback(() => {
    pass.current = true;
    setTimeout(() => (pass.current = false), 0);
  }, []);
  // One function for the page's life, so the router keeps one blocker instead of a new one on every render.
  const shouldBlockFn = React.useCallback(({ current, next }: { current: { pathname: string }; next: { pathname: string } }) => {
    if (pass.current) {
      pass.current = false;
      return false;
    }
    return current.pathname !== next.pathname;
  }, []);
  const blocker = useBlocker({ shouldBlockFn, disabled: !dirty, enableBeforeUnload: false, withResolver: true });
  const base = useUnsavedChanges(dirty, blocker.status === "blocked" ? { proceed: blocker.proceed, stay: blocker.reset } : null);
  const baseLeave = base.leave;
  // Leaving on purpose (Cancel that also moves to a list): the move it makes is not asked about a second time.
  const leave = React.useCallback(
    (close: () => void) =>
      baseLeave(() => {
        allowNextMove();
        close();
      }),
    [baseLeave, allowNextMove],
  );
  return { leave, prompt: base.prompt, allowNextMove };
}
