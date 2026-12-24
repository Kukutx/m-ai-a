/**
 * Delete the installation's examples in one go (views/setup.js removeExamples): it asks with the whole list of what
 * goes, and what stays. The server deletes that list or nothing: when anything of it changed meanwhile (409), the
 * dialog says so and asks again with the list as it is now.
 */
import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { SetupExamples, SetupState } from "@m-ai-a/protocol";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { intoView } from "../../inView";
import { api, ApiError } from "../../session/api";
import { useQueryKey } from "../../session/session";
import { ErrorNotice } from "../../shell/ErrorNotice";

export function RemoveExamplesDialog({ examples, onClose, onCloseAutoFocus }: { examples: SetupExamples; onClose: () => void; onCloseAutoFocus: (e: Event) => void }) {
  const { t, lang, plural } = useI18n();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const [shown, setShown] = React.useState(examples);
  const [changed, setChanged] = React.useState(false);
  const [error, setError] = React.useState<unknown>(null);
  const [sending, setSending] = React.useState(false);
  const title = React.useRef<HTMLHeadingElement>(null);
  const num = (n: number) => n.toLocaleString(lang);
  const since = shown.since ? new Date(shown.since).toLocaleDateString(lang, { day: "numeric", month: "long", year: "numeric" }) : "";

  /** Every page may have shown one of them: its lists, counts and checks are read again. */
  const finish = () => {
    onClose();
    void queryClient.invalidateQueries({ queryKey: key() });
  };
  const remove = async () => {
    setSending(true);
    setError(null);
    try {
      await api(`/v1/admin/examples?revision=${encodeURIComponent(shown.revision)}`, { method: "DELETE" });
      finish();
    } catch (err) {
      if (!(err instanceof ApiError) || err.reason !== "changed") return setError(err);
      try {
        const now = (await api<SetupState>("/v1/admin/setup")).examples;
        if (!now?.remove.length) return finish();
        setShown(now);
        setChanged(true);
        title.current?.focus({ preventScroll: true });
      } catch (again) {
        setError(again);
      }
    } finally {
      setSending(false);
    }
  };

  const groups = [
    { name: t("Widgets"), kind: "widget" },
    { name: t("Assistants"), kind: "assistant" },
    { name: t("Knowledge sources"), kind: "source" },
    { name: t("Test sets"), kind: "suite" },
  ]
    .map(({ name, kind }) => ({ name, items: shown.remove.filter((x) => x.kind === kind) }))
    .filter((g) => g.items.length);
  const why = { person: t("somebody works only on this site"), confirmed: t("a check before going live is confirmed on it"), used: t("something that stays uses it") };

  return (
    <Dialog open onOpenChange={(o) => o || sending || onClose()}>
      <DialogContent
        onCloseAutoFocus={onCloseAutoFocus}
        // On the title, not on a button of the pinned footer, which would scroll a long list past its beginning; Enter
        // deletes nothing.
        opensOn="title"
        className="sm:max-w-lg"
      >
        <DialogHeader>
          <DialogTitle ref={title} tabIndex={-1}>
            {t("Delete the examples?")}
          </DialogTitle>
          <DialogDescription>{t("What you changed is yours and stays. This cannot be undone.")}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3 text-sm">
          {changed ? (
            // Each new list is read from its beginning.
            <p key={shown.revision} ref={intoView} role="status" className="font-medium">
              {t("Something changed meanwhile, so nothing was deleted. This is the list now.")}
            </p>
          ) : null}
          <dl className="flex flex-col gap-2">
            {groups.map((g) => (
              <div key={g.name}>
                <dt className="font-medium">{t("{0} ({1})", g.name, num(g.items.length))}</dt>
                <dd dir="auto" className="wrap-anywhere text-muted-foreground">
                  {g.items.map((x) => x.name).join(", ")}
                </dd>
              </div>
            ))}
          </dl>
          {shown.conversations ? (
            <p>{shown.conversations === 1 ? t("1 conversation goes with them, held on {0}.", since) : t("{0} conversations go with them, the first held on {1}.", num(shown.conversations), since)}</p>
          ) : null}
          {shown.testRuns ? <p>{plural(shown.testRuns, "The results of 1 past test run go with them.", "The results of {0} past test runs go with them.")}</p> : null}
          {shown.stay.length ? (
            <div>
              <p className="font-medium">{t("These stay, being in use:")}</p>
              <ul className="flex list-disc flex-col gap-1 ps-5 text-muted-foreground">
                {shown.stay.map((x) => (
                  <li key={`${x.kind}:${x.id}`} dir="auto">
                    {t("{0}: {1}", x.name, why[x.reason] ?? why.used)}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {error ? (
            <div ref={intoView}>
              <ErrorNotice error={error} />
            </div>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={sending} onClick={onClose}>
            {t("Cancel")}
          </Button>
          <Button variant="destructive" disabled={sending} onClick={() => void remove()}>
            {sending ? <Spinner aria-hidden="true" /> : null}
            {t("Delete the examples")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
