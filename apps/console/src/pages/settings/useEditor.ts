/**
 * One form of Settings over what the server gives: the values as opened, as typed, and the revision read with them.
 *
 * When the server's data comes again (a save of another form on this page, a read when the window gets the focus):
 * - a form without changes shows it;
 * - a form with changes whose own fields nobody else changed takes the new revision and keeps what was typed, so a
 *   save of another part of the same settings never makes this one look overtaken;
 * - a form with changes whose fields someone else saved meanwhile says so (`overtaken`), and its save would be
 *   refused by the revision check: «Reload and keep my changes» puts this person's changes on the saved values.
 */
import * as React from "react";
import { isDirty, keepMyChanges, revisionOf, sameValue } from "./model";

export interface Editor<F> {
  form: F;
  opened: F;
  dirty: boolean;
  revision: number | undefined;
  /** Someone else saved this form's values since it opened, while it holds changes. */
  overtaken: boolean;
  set: (patch: Partial<F>) => void;
  /** After a save: the saved data, with anything typed while it was on its way kept. */
  saved: (sent: F, data: unknown) => void;
  /** The data read again: this person's changes put on it. */
  rebase: (data: unknown) => void;
  /** Back to the values as opened. */
  reset: () => void;
}

interface State<F> {
  opened: F;
  form: F;
  revision: number | undefined;
  overtaken: boolean;
}

export function useEditor<D, F extends object>(data: D, toForm: (d: D) => F): Editor<F> {
  const convert = React.useRef(toForm);
  convert.current = toForm;
  const [state, setState] = React.useState<State<F>>(() => ({ opened: toForm(data), form: toForm(data), revision: revisionOf(data), overtaken: false }));

  // The server's data came again.
  const seen = React.useRef(data);
  React.useEffect(() => {
    if (seen.current === data) return;
    seen.current = data;
    const fresh = convert.current(data);
    const revision = revisionOf(data);
    setState((s) => {
      if (!isDirty(s.opened, s.form)) return { opened: fresh, form: fresh, revision, overtaken: false };
      if (sameObject(fresh, s.opened)) return { ...s, revision, overtaken: false };
      return { ...s, overtaken: true };
    });
  }, [data]);

  const set = React.useCallback((patch: Partial<F>) => setState((s) => ({ ...s, form: { ...s.form, ...patch } })), []);
  const saved = React.useCallback((sent: F, d: unknown) => {
    const fresh = convert.current(d as D);
    setState((s) => ({ opened: fresh, form: keepMyChanges(sent, s.form, fresh), revision: revisionOf(d), overtaken: false }));
  }, []);
  const rebase = React.useCallback((d: unknown) => {
    const fresh = convert.current(d as D);
    setState((s) => ({ opened: fresh, form: keepMyChanges(s.opened, s.form, fresh), revision: revisionOf(d), overtaken: false }));
  }, []);
  const reset = React.useCallback(() => setState((s) => ({ ...s, form: s.opened })), []);

  return { ...state, dirty: isDirty(state.opened, state.form), set, saved, rebase, reset };
}

const sameObject = (a: object, b: object): boolean => Object.keys({ ...a, ...b }).every((k) => sameValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
