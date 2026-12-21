/**
 * What every form of Settings ends with: the notices (someone else saved meanwhile, a refused save), who saved it last,
 * and Save with «Undo changes». A save refused because someone saved since (409 `changed`) keeps what was typed and
 * offers to read the saved values again with this person's changes put back.
 */
import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Alert, AlertDescription } from "@m-ai-a/ui/components/alert";
import { Button } from "@m-ai-a/ui/components/button";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { Info } from "lucide-react";
import { api } from "../../session/api";
import { useQueryKey } from "../../session/session";
import { changedMeanwhile, ErrorNotice, errorWords } from "../../shell/ErrorNotice";
import { dateTime } from "../../words";
import { focusRefused, labelsIn, refusedOf, type Refused } from "../../shell/formFields";
import { sendsChanges } from "./model";
import type { Editor } from "./useEditor";

/** "Last saved by … on …", or nothing before the first save. */
export function SavedBy({ at, by }: { at: string | null | undefined; by: string | null | undefined }) {
  const { t, lang } = useI18n();
  if (!at) return null;
  return <p className="text-sm text-muted-foreground">{by ? t("Last saved by {0} on {1}.", by, dateTime(lang, at)) : t("Last saved on {0}.", dateTime(lang, at))}</p>;
}

export interface FormSave<F> {
  /** Sends the save; refused or failed: the error. */
  save: () => void;
  pending: boolean;
  error: unknown;
  refused: Refused;
  labels: Record<string, string>;
  /** Reads the settings again with this person's changes put back (after someone else saved). */
  reload: () => void;
  reloading: boolean;
  reloadError: unknown;
  /** A status to announce: the save went through, or the reload did. */
  status: string | null;
  editor: Editor<F>;
}

/**
 * The save of one form: the body (only the fields changed, and the revision read), the call, the server's answer put
 * where every form of the page reads it (`cache`), and the refusal shown on the fields it names.
 */
export function useFormSave<F extends object, D>({
  editor,
  form,
  path,
  method = "PATCH",
  body,
  cache,
  read,
  container,
  done,
}: {
  editor: Editor<F>;
  /** The form's id (for the ids of its fields). */
  form: string;
  path: string;
  method?: "PATCH" | "PUT";
  body: (opened: F, typed: F, revision: number | undefined) => Record<string, unknown>;
  /** Where the page keeps the answer: the key's parts after the person's (`useQueryKey` puts those first). */
  cache: readonly unknown[];
  /** Reads the settings again (for «Reload and keep my changes»). */
  read: () => Promise<D>;
  container: React.RefObject<HTMLElement | null>;
  /** After a save went through, with the server's answer. */
  done?: (saved: D) => void;
}): FormSave<F> {
  const { t, lang } = useI18n();
  const queryClient = useQueryClient();
  const key = useQueryKey();
  const [labels, setLabels] = React.useState<Record<string, string>>({});
  const [status, setStatus] = React.useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: async (sent: F) => {
      const b = body(editor.opened, sent, editor.revision);
      // Nothing changed after all (a field typed and put back): nothing to send.
      if (!sendsChanges(b)) return null;
      return { sent, saved: await api<D>(path, { method, body: b }) };
    },
    onMutate: () => setStatus(null),
    onSuccess: (r) => {
      if (!r) return editor.reset();
      editor.saved(r.sent, r.saved);
      queryClient.setQueryData(key(...cache), r.saved);
      setStatus(t("Saved."));
      done?.(r.saved);
    },
    onError: () => setLabels(labelsIn(container.current)),
  });
  const reload = useMutation({
    mutationFn: read,
    onSuccess: (fresh) => {
      editor.rebase(fresh);
      queryClient.setQueryData(key(...cache), fresh);
      mutation.reset();
      setStatus(t("Reloaded as saved by the other person, with your changes kept. Check them, then save."));
    },
  });
  const error = mutation.error;
  const refused = refusedOf(error && !changedMeanwhile(error) ? errorWords({ t, lang }, error, labels) : null);
  // Once the refused values are marked, the first one takes the focus and reads its sentence.
  React.useEffect(() => {
    if (refused.size) focusRefused(container.current, form, refused);
    // Only when a save ends refused, not while the person types.
  }, [error]);
  // A new change after a save: «Saved.» no longer describes the form.
  React.useEffect(() => {
    if (editor.dirty && status) setStatus(null);
  }, [editor.dirty]);
  return {
    save: () => {
      if (!mutation.isPending) mutation.mutate(editor.form);
    },
    pending: mutation.isPending,
    error,
    refused,
    labels,
    reload: () => reload.mutate(),
    reloading: reload.isPending,
    reloadError: reload.error,
    status,
    editor,
  };
}

/** The end of a form: the notices, who saved last, and its buttons. Off when the person may not change it. */
export function FormEnd<F>({ s, readOnly = false, savedBy }: { s: FormSave<F>; readOnly?: boolean; savedBy?: React.ReactNode }) {
  const { t } = useI18n();
  const conflict = s.error && changedMeanwhile(s.error);
  return (
    <div className="flex flex-col gap-3 border-t pt-4">
      {s.editor.overtaken && !conflict ? (
        <Alert variant="info">
          <Info aria-hidden="true" />
          <AlertDescription>
            <p>{t("Someone else saved these settings meanwhile. Reload them to see their values, with your changes kept.")}</p>
            <ReloadButton s={s} />
          </AlertDescription>
        </Alert>
      ) : null}
      {s.error ? (
        conflict ? (
          <div className="flex flex-col items-start gap-2">
            <ErrorNotice error={s.error} />
            <ReloadButton s={s} />
          </div>
        ) : (
          <ErrorNotice error={s.error} labels={s.labels} />
        )
      ) : null}
      {s.reloadError ? <ErrorNotice error={s.reloadError} /> : null}
      <p role="status" className="text-sm empty:hidden">
        {s.status}
      </p>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">{savedBy}</div>
        {readOnly ? null : (
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" disabled={!s.editor.dirty || s.pending} onClick={s.editor.reset}>
              {t("Undo changes")}
            </Button>
            <Button type="submit" disabled={s.pending}>
              {s.pending ? <Spinner aria-hidden="true" /> : null}
              {t("Save")}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

function ReloadButton<F>({ s }: { s: FormSave<F> }) {
  const { t } = useI18n();
  return (
    <Button type="button" variant="outline" size="sm" className="mt-2" disabled={s.reloading} onClick={s.reload}>
      {s.reloading ? <Spinner aria-hidden="true" /> : null}
      {t("Reload and keep my changes")}
    </Button>
  );
}

/** A form's submit: the browser's checks first, then the save. */
export const onSubmit = (save: () => void) => (e: React.FormEvent) => {
  e.preventDefault();
  save();
};

/** The notice of settings this organisation reads but its server's operator sets. */
export function OperatorSets() {
  const { t } = useI18n();
  return (
    <Alert variant="info">
      <Info aria-hidden="true" />
      <AlertDescription>{t("Set by the operator of this server.")}</AlertDescription>
    </Alert>
  );
}

/** GET of a settings resource, for «Reload and keep my changes». */
export const readFrom =
  <D,>(path: string) =>
  () =>
    api<D>(path);
