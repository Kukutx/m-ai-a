/**
 * What a page waits for before it is drawn: a part above others, or one that changes them, comes with them, not after
 * them, so nothing moves under the person's eyes. Never for long, never for a read that fails, and only before the first
 * drawing: a read that failed and is made again is on its way anew, and what is on the screen stays. Another person's or
 * customer's pages are drawn afresh (main.tsx), and wait anew.
 */
import { useEffect, useState } from "react";
import type { UseQueryResult } from "@tanstack/react-query";

/** How long what is ready waits for what comes with it. */
const HELD_MS = 1_000;

/** A read on its way: not one nobody asked for, nor one that has already failed (what waits goes on without it). */
export const coming = (q: Pick<UseQueryResult, "isLoading" | "failureCount">): boolean => q.isLoading && !q.failureCount;

/** Whether it is so, or has been so since the page opened: what was drawn once is not taken away. */
export function useOnce(so: boolean): boolean {
  const [been, setBeen] = useState(so);
  if (so && !been) setBeen(true);
  return so || been;
}

/** Whether what is `ready` still waits: while `waiting`, no longer than HELD_MS; after it the rest comes when it can. */
export function useHeld(waiting: boolean, ready: boolean): boolean {
  const [late, setLate] = useState(false);
  const drawn = useOnce(ready && (!waiting || late));
  useEffect(() => {
    if (!waiting || !ready) return;
    const timer = setTimeout(() => setLate(true), HELD_MS);
    return () => clearTimeout(timer);
  }, [waiting, ready]);
  return waiting && !drawn;
}
