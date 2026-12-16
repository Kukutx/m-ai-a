/**
 * The kit's unsaved-changes guard, wired to the console's router: a menu entry, Back or any other move to another
 * page is held while the form holds changes that are not saved, and goes on only when the person agrees. A move that
 * stays on the page (its period, a tab in its address) keeps the form, so it passes. Leaving the page altogether (a
 * reload, the classic console in the same tab) is the browser's own prompt, in the kit.
 *
 * Back or Forward pressed again while the question is open (TanStack Router would hold that move too, and lose the
 * first) is set aside: the answer is for the first move, and the address goes back to where that move took it before
 * the answer, so address and page stay in step. When the person agrees to leave, the other forms on the page let the
 * same move pass: one question per move.
 */
import * as React from "react";
import { useBlocker, type RouterHistory } from "@tanstack/react-router";
import { useUnsavedChanges, type UnsavedChanges } from "@m-ai-a/ui/components/unsaved-changes";

export interface UnsavedGuard extends UnsavedChanges {
  /**
   * Lets the move that follows at once pass without asking: call it after a successful save, before moving away (the
   * form still reads as changed until it draws again). A later move asks as usual.
   */
  allowNextMove: () => void;
}

/** Where the browser's history is now: TanStack Router numbers its entries in their state. */
const historyIndex = (): number | null => {
  const at = (window.history.state as Record<string, unknown> | null)?.["__TSR_index"];
  return typeof at === "number" ? at : null;
};

/** The person agreed to drop typed text for the move under way: the other forms let it pass. */
let agreed = false;
function agree() {
  agreed = true;
  setTimeout(() => (agreed = false), 0);
}

/** The session ended (holdMoves): no form asks, every move is refused. */
let holding = false;

/**
 * While the session has ended, under the sign-in over the page (main.tsx): every move (Back, Forward, a link, a page's
 * own navigation) is refused without a word, the address stays where it was, and no form asks, so nothing opens over
 * the sign-in and nothing typed is dropped. The returned function lets moves go again, as before.
 */
export function holdMoves(history: RouterHistory): () => void {
  holding = true;
  const release = history.block({ blockerFn: () => true, enableBeforeUnload: false });
  return () => {
    holding = false;
    release();
  };
}

export function useUnsavedGuard(dirty: boolean): UnsavedGuard {
  const pass = React.useRef(false);
  const allowNextMove = React.useCallback(() => {
    pass.current = true;
    setTimeout(() => (pass.current = false), 0);
  }, []);
  /** Where the held move left the address (Back moves it before asking; a link does not). */
  const heldAt = React.useRef<number | null>(null);
  // One function for the page's life, so the router keeps one blocker instead of a new one on every render.
  const shouldBlockFn = React.useCallback(({ current, next }: { current: { pathname: string }; next: { pathname: string } }) => {
    // Held silently instead (holdMoves).
    if (holding) return false;
    if (pass.current || agreed) {
      pass.current = false;
      return false;
    }
    if (current.pathname === next.pathname) return false;
    heldAt.current = historyIndex();
    return true;
  }, []);
  const blocker = useBlocker({ shouldBlockFn, disabled: !dirty, enableBeforeUnload: false, withResolver: true });
  const blocked = blocker.status === "blocked";

  // While asked, the browser's further moves are set aside before the router sees them; `settle` takes the address
  // back to where the held move left it, then the answer goes to the router.
  const aside = React.useRef<{ stop: () => void; settle: () => Promise<void> } | null>(null);
  React.useEffect(() => {
    if (!blocked) return;
    let arrived: (() => void) | null = null;
    const setAside = (e: PopStateEvent) => {
      e.stopImmediatePropagation();
      arrived?.();
    };
    window.addEventListener("popstate", setAside, true);
    const stop = () => window.removeEventListener("popstate", setAside, true);
    const settle = async () => {
      const now = historyIndex();
      const back = heldAt.current;
      if (now === null || back === null || now === back) return;
      await new Promise<void>((resolve) => {
        const done = setTimeout(resolve, 1000);
        arrived = () => {
          clearTimeout(done);
          resolve();
        };
        window.history.go(back - now);
      });
    };
    aside.current = { stop, settle };
    return () => {
      stop();
      aside.current = null;
    };
  }, [blocked]);
  const answer = React.useCallback(
    (decide: (() => void) | undefined) => async () => {
      const now = aside.current;
      await now?.settle();
      // The router's own step back (Keep editing after Back) must reach it.
      now?.stop();
      decide?.();
    },
    [],
  );
  const held = React.useMemo(
    () =>
      blocked
        ? {
            proceed: answer(() => {
              agree();
              blocker.proceed?.();
            }),
            stay: answer(blocker.reset),
          }
        : null,
    [blocked, answer, blocker.proceed, blocker.reset],
  );
  const base = useUnsavedChanges(dirty, held);
  const baseLeave = base.leave;
  // Leaving on purpose (Cancel that also moves to a list): the move it makes is not asked about a second time, by
  // this form or, when the person agreed to drop its text, by another.
  const leave = React.useCallback(
    (close: () => void) =>
      baseLeave(() => {
        if (dirty) agree();
        else allowNextMove();
        close();
      }),
    [baseLeave, allowNextMove, dirty],
  );
  return { leave, prompt: base.prompt, allowNextMove };
}
