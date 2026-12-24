/**
 * What a page waits for before it is drawn: a part above others, or one that changes them, comes with them, not after
 * them, so nothing moves under the person's eyes. Never for long, and never for a read that fails.
 */
import { useEffect, useState } from "react";
import type { UseQueryResult } from "@tanstack/react-query";

/** How long what is ready waits for what comes with it. */
const HELD_MS = 1_000;

/** A read on its way: not one nobody asked for, nor one that has already failed (what waits goes on without it). */
export const coming = (q: Pick<UseQueryResult, "isLoading" | "failureCount">): boolean => q.isLoading && !q.failureCount;

/** Whether what is `ready` still waits: while `waiting`, no longer than HELD_MS; after it the rest comes when it can. */
export function useHeld(waiting: boolean, ready: boolean): boolean {
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!waiting || !ready) return;
    const timer = setTimeout(() => setLate(true), HELD_MS);
    return () => clearTimeout(timer);
  }, [waiting, ready]);
  return waiting && !late;
}
