/** A sign-in form's request, one at a time: its busy state, its message, and what happens when the person leaves. */
import * as React from "react";
import { useI18n } from "@m-ai-a/ui/i18n";
import { hasEnded } from "./errors";
import { refusal } from "./parts";

/**
 * Runs one request at a time for a form: busy state, the error message, and no double submit. Whoever leaves the form
 * (another account, back to the sign-in, another link) is done with its request: `signal` stops it (signInCall), and an
 * answer that comes all the same is dropped, because `fn` gets `live()` and applies it only while that is true.
 * `quiet()`: the form shows another way now (a recovery code in place of the app's), so the call under way may still
 * succeed, but its error is not shown there. `ended`: the sign-in is over, the step keeps its message and offers only
 * the way back.
 */
export function useSubmit() {
  const { t } = useI18n();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<React.ReactNode>(null);
  const [ended, setEnded] = React.useState(false);
  const generation = React.useRef(0);
  const errors = React.useRef(0);
  const stop = React.useRef(new AbortController());
  React.useEffect(() => {
    if (stop.current.signal.aborted) stop.current = new AbortController();
    return () => {
      generation.current++;
      stop.current.abort();
    };
  }, []);
  /** Runs a sign-in call; false when it failed (its message is shown). */
  const run = async (fn: (live: () => boolean, signal: AbortSignal) => Promise<void>, onError?: (err: unknown) => boolean): Promise<boolean> => {
    if (busy) return false;
    const mine = generation.current;
    const mineErrors = errors.current;
    const live = () => mine === generation.current;
    setBusy(true);
    setError(null);
    try {
      await fn(live, stop.current.signal);
      return true;
    } catch (err) {
      if (live() && mineErrors === errors.current && !onError?.(err)) {
        setError(refusal(err, t));
        setEnded(hasEnded(err));
      }
      return false;
    } finally {
      if (live()) setBusy(false);
    }
  };
  const quiet = () => {
    errors.current++;
    setError(null);
  };
  return { busy, error, ended, setError, run, quiet };
}
